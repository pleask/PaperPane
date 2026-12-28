'use strict'
// node tests/snapshot-html.cjs
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { createServer } = require('node:http')
if (!process.versions.electron) {
  const dir = mkdtempSync(join(require('node:os').tmpdir(), 'paperpane-html-test-'))
  try {
    const run = require('node:child_process').spawnSync(require('electron'), [__filename, dir], {
      stdio: 'inherit',
      timeout: 45000,
    })
    if (run.error) throw run.error
    process.exitCode = run.status ?? 1
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  return
}
const { app, BrowserWindow } = require('electron')
const { prepareSnapshot } = require('../desktop/snapshot.cjs')

if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app.setPath('userData', process.argv[2])
app.on('window-all-closed', () => {})
const open = (html, meta) => prepareSnapshot(Buffer.from(html), meta)
function flatten(nodes) {
  return nodes.flatMap((node) =>
    typeof node === 'string' ? [] : [node, ...flatten(node.children || [])],
  )
}
let requests = 0
const server = createServer((_, res) => {
  requests++
  res.end()
})

async function run() {
  await app.whenReady()
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const leak = 'http://127.0.0.1:' + server.address().port + '/unexpected'
  const source = 'https://example.com/papers/one'
  const date = '2026-11-17T15:54:19.000Z'
  const input = [
    '<!doctype html><title>Page title</title>',
    '<meta name="paperledge-source" content="' + source + '">',
    '<meta name="paperledge-captured" content="' + date + '">',
    '<meta http-equiv="refresh" content="0;url=' + leak + '">',
    '<base href="' + leak + '"><link rel="stylesheet" href="' + leak + '">',
    '<main><h1>Visible title</h1><nav>Removed sibling</nav>',
    '<p id="first" onclick="alert(1)" data-pp-marks="FAKEKEY1" class="byline" style="position:fixed; font-weight:bold; background:url(' +
      leak +
      ')">Read <em>this</em> closely.</p>',
    '<p>Another paragraph</p><p hidden>Hidden text</p><p style="display:none">Invisible text</p>',
    '<form><textarea>Secret</textarea></form><iframe src="' + leak + '"></iframe>',
    '<script>fetch("' +
      leak +
      '")</script><img src="' +
      leak +
      '" onerror="fetch(this.src)" alt="Diagram">',
    '<svg width="24" height="12" aria-label="A dot"><circle cx="5" cy="5" r="3"/></svg>',
    '<a href="#first">A</a><a href="./one#fn%202">B</a><a href="../two?q=3#other">C</a>',
    '<a href="javascript:alert(1)">D</a><a href="file:///tmp/no">E</a>',
    '<a href="https://user:pass@example.com/">F</a><a href="https://paperpane.invalid/mark/FAKEKEY1">G</a>',
    '<ol reversed type="I" start="11"><li value="7">number</li></ol>',
    '<table><caption>Stats</caption><tr><td colspan="2" rowspan="3">π</td></tr></table>',
    '<figure><pre><code> a\n   b</code></pre><figcaption>Example</figcaption></figure>',
    '<math display="block"><semantics><mfrac><mi>a</mi><mn>2</mn></mfrac><annotation>Duplicate TeX</annotation></semantics></math></main>',
    '<aside><a name="fn 2" id="note">Footnote</a></aside>',
  ].join('')
  const { title, bytes } = await open(input, {
    title: 'Library title',
    url: 'https://other.test/',
    marks: [
      { key: 'TARGET01', selector: 'main > p:nth-child(3)' },
      { key: 'TARGET02', selector: '#first' },
      { key: 'TARGET03', selector: 'p' },
      { key: 'TARGET04', selector: '[' },
    ],
  })
  assert.equal(title, 'Library title')
  assert.ok(Buffer.isBuffer(bytes))
  const json = bytes.toString('utf8')
  assert.doesNotMatch(
    json,
    /Removed sibling|Secret|Hidden text|Invisible text|unexpected|javascript:|onclick|onerror|FAKEKEY1|TARGET0[34]|position:|background:|file:|pass@|paperpane.invalid/,
  )
  const { nodes, url, captured } = JSON.parse(json)
  assert.equal(url, source)
  assert.equal(captured, date)
  assert.equal(nodes[0].attrs.class, 'byline')
  assert.match(nodes[0].children[0], /example.com.*2026-11-17/)
  const items = flatten(nodes)
  const all = (tag) => items.filter((n) => n.tag === tag)
  assert.deepEqual(all('h1'), [{ tag: 'h1', children: ['Visible title'] }])
  assert.deepEqual(all('p')[0], {
    tag: 'p',
    attrs: {
      'data-pp-marks': 'TARGET01 TARGET02',
      'data-pp-anchor': 'first',
      style: 'font-weight:bold',
    },
    children: ['Read ', { tag: 'em', children: ['this'] }, ' closely.'],
  })
  assert.deepEqual(
    all('a')
      .map((n) => n.attrs?.href)
      .filter(Boolean),
    ['#first', '#fn%202', 'https://example.com/two?q=3#other'],
  )
  assert.deepEqual(
    items
      .map((n) => n.attrs?.['data-pp-anchor'])
      .filter(Boolean)
      .sort(),
    ['first', 'fn 2', 'note'],
  )
  assert.match(json, /Footnote/)
  assert.match(json, /Diagram/)
  assert.equal(all('img').length, 1)
  assert.match(all('img')[0].attrs.src, /^data:image\/png;base64,/)
  assert.equal(all('img')[0].attrs.alt, 'A dot')
  assert.deepEqual(all('ol')[0].attrs, { reversed: '', type: 'I', start: '11' })
  assert.deepEqual(all('li')[0].attrs, { value: '7' })
  assert.deepEqual(all('td')[0].attrs, { colspan: '2', rowspan: '3' })
  assert.deepEqual(all('code')[0].children, [' a\n   b'])
  assert.equal(all('figcaption').length, 1)
  assert.equal(all('math')[0].attrs.display, 'block')
  assert.equal(all('mfrac').length, 1)
  assert.doesNotMatch(json, /Duplicate TeX/)
  const second = await open(
    '<title>Saved</title><a href="#a">See</a><p id="a">Here</p><img src="' +
      all('img')[0].attrs.src +
      '">',
  )
  const local = JSON.parse(second.bytes.toString())
  assert.equal(local.url, undefined)
  assert.deepEqual(local.nodes[0], { tag: 'h1', children: ['Saved'] })
  assert.equal(flatten(local.nodes).find((n) => n.tag === 'a').attrs.href, '#a')
  assert.equal(flatten(local.nodes).find((n) => n.tag === 'img').attrs.src, all('img')[0].attrs.src)
  const small =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const embedded = await open(
    '<form><main>Private form</main></form><div style="display:none"><main>Hidden article</main></div><img src="' +
      small +
      '">',
  )
  assert.doesNotMatch(embedded.bytes.toString(), /Private form|Hidden article/)
  assert.equal(
    flatten(JSON.parse(embedded.bytes.toString()).nodes).find((n) => n.tag === 'img').attrs.src,
    small,
  )
  await assert.rejects(open('<script>console.log("x")</script>'), /readable copy/)
  await assert.rejects(open('Private page', { restricted: true }), /unavailable/)
  await assert.rejects(open('Empty page', { empty: true }), /unavailable/)
  assert.equal(BrowserWindow.getAllWindows().length, 0)
  assert.equal(requests, 0)
  console.log('HTML snapshot, annotations, local anchors, formatting and offline isolation passed')
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    server.close()
    app.exit(process.exitCode || 0)
  })
