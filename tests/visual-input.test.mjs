import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import { dirname, basename } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { codexJson } from '../desktop/rank.cjs'
import { visualEvidence } from '../src/visualEvidence.ts'
import { named } from '../src/core.ts'

function stub(t, fail = false) {
  const calls = []
  const exists = fs.existsSync
  t.mock.method(fs, 'existsSync', (path) => path.endsWith('/codex') || exists(path))
  t.mock.method(childProcess, 'spawn', (_cmd, args, opts) => {
    const proc = new EventEmitter()
    proc.stdin = new PassThrough()
    proc.stdout = new PassThrough()
    proc.stderr = new PassThrough()
    const call = { args, opts, files: fs.readdirSync(opts.cwd), input: '', images: [] }
    calls.push(call)
    proc.stdin.on('data', (part) => {
      call.input += part
    })
    proc.stdin.on('end', () => {
      if (args[0] === 'login') proc.stderr.write('Logged in using ChatGPT\n')
      else {
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '--image') {
            const path = args[i + 1]
            call.images.push({
              path,
              mode: fs.statSync(path).mode & 0o777,
              bytes: fs.readFileSync(path),
            })
          }
        }
        fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], '{"read":true}')
        if (fail) return proc.emit('close', 1, null)
      }
      proc.emit('close', 0, null)
    })
    return proc
  })
  return calls
}
const ask = {
  prompt: 'Read the bars.',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: { read: { type: 'boolean' } },
    required: ['read'],
  },
  purpose: 'read the figure',
  timeoutMs: 28000,
}
const jpg = (width = 16) => createCanvas(width, 16).toBuffer('image/jpeg', 90)

test('question crops travel as ordered temporary attachments only and are removed', async (t) => {
  const calls = stub(t)
  const images = [jpg(), new Uint8Array(jpg(20)), jpg(40)]
  assert.deepEqual(await codexJson({ ...ask, images }), { read: true })
  const [login, exec] = calls
  assert.deepEqual(login.files, [])
  assert.equal(exec.images.length, 3)
  assert.equal(exec.input, ask.prompt)
  assert.ok(exec.args.includes('web_search="disabled"'))
  assert.ok(exec.args.includes('gpt-6.1-terra'))
  assert.equal(exec.opts.timeout, 28000)
  for (const [i, { path, mode, bytes }] of exec.images.entries()) {
    assert.deepEqual(bytes, Buffer.from(images[i]))
    assert.equal(dirname(path), exec.opts.cwd)
    assert.equal(basename(path), 'crop-' + (i + 1) + '.jpg')
    assert.equal(mode, 0o600)
  }
  assert.equal(fs.existsSync(exec.opts.cwd), false)
})

test('a failed model request cleans up JPEGs and caps runtime', async (t) => {
  const calls = stub(t, true)
  await assert.rejects(
    codexJson({ ...ask, images: [jpg()], timeoutMs: 5000000 }),
    /could not read the figure/,
  )
  assert.equal(calls[1].opts.timeout, 45000)
  assert.equal(fs.existsSync(calls[1].opts.cwd), false)
})

test('paths, malformed crops, large inputs and web requests with images are declined before login', async (t) => {
  const calls = stub(t)
  const img = jpg()
  for (const images of [
    null,
    '/private/notes.jpg',
    ['/private/notes.jpg'],
    [{}],
    [img, img, img, img],
    new Array(2),
    [new Uint8Array(24)],
    [jpg(1501)],
    [img.subarray(0, -1)],
    [Buffer.alloc(1500001)],
  ]) {
    await assert.rejects(codexJson({ ...ask, images }), /image/)
  }
  await assert.rejects(codexJson({ ...ask, images: [img], searchDomains: ['arxiv.org'] }), /image/)
  assert.equal(calls.length, 0)
})

test('visual evidence preserves the chart and excludes other parts of the page', async (t) => {
  const previous = globalThis.document
  globalThis.document = {
    createElement: () => {
      const canvas = createCanvas(1, 1)
      canvas.toBlob = (done, mime, quality) =>
        done(new Blob([canvas.toBuffer('image/jpeg', quality * 100)], { type: mime }))
      return canvas
    },
  }
  t.after(() => {
    if (previous) globalThis.document = previous
    else delete globalThis.document
  })
  const page = {
    getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
    render({ canvas, viewport, transform }) {
      const ctx = canvas.getContext('2d')
      ctx.save()
      if (transform) ctx.transform(...transform)
      ctx.scale(viewport.width / 600, viewport.height / 800)
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, 600, 800)
      ctx.fillStyle = '#f00'
      ctx.fillRect(50, 60, 500, 20)
      ctx.fillStyle = '#008060'
      ctx.fillRect(50, 120, 500, 180)
      ctx.fillStyle = '#111'
      ctx.fillRect(50, 315, 240, 8)
      ctx.fillStyle = '#f00'
      ctx.fillRect(50, 425, 500, 20)
      ctx.restore()
      return { promise: Promise.resolve(), cancel() {} }
    },
  }
  const rows = [
    [60, 'Before'],
    [315, 'Figure 1. Example chart.'],
    [425, 'After'],
  ].map(([y, text]) => ({ x: 50 / 600, y: y / 800, w: 0.4, h: 0.014, text }))
  const book = { sheets: [{ rows }], pdf: { getPage: async () => page } }
  const signal = new AbortController().signal
  const figure = named('figure.1', 0, 315 / 800)
  const bytes = await visualEvidence(book, figure, signal)
  assert.ok(bytes instanceof Uint8Array)
  const image = await loadImage(Buffer.from(bytes))
  assert.equal(image.width, 1500)
  assert.ok(image.height < 800 && image.height > 525)
  const c = createCanvas(image.width, image.height),
    ctx = c.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const data = ctx.getImageData(0, 0, image.width, image.height).data
  let red = 0,
    green = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 190 && data[i + 1] < 80) red++
    if (data[i] < 50 && data[i + 1] > 90) green++
  }
  assert.equal(red, 0)
  assert.ok(green > image.width * image.height * 0.65)
  assert.equal(await visualEvidence(book, named('section.1', 0, 0.1), signal), undefined)
  await assert.rejects(visualEvidence(book, figure, AbortSignal.abort()), { name: 'AbortError' })
})
