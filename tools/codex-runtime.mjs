import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, copyFileSync, chmodSync, createReadStream } from 'node:fs'
import { basename, join, resolve } from 'node:path'

// One official Apple Silicon release, including its original Developer ID
// signature. The Node launcher, shell tools and voice components aren't needed.
const version = '0.179.0-darwin-arm64'
const archive = 'codex-' + version + '.tgz'
const sha512 = 'JOzMa/uSwC1HH4qnyNtWF9Mr5cwjF1ZEyC+JlahIja13aBw8K1rEKdSJhYSUddG2aprUwlaIPHAtjs8QSQjnMg=='
// The agent uses the second helper for web search even when shell tools are disabled.
const sha256 = {
  codex: 'dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf',
  'codex-code-mode-host': '688664cd7a94fd10e14f5620356fef2114141ddd419e0da50c7d6aacffd332cf',
}
async function digest(file, algorithm, format) {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest(format)
}
export async function verifyHelper(file) {
  if ((await digest(file, 'sha256', 'hex')) !== sha256[basename(file)])
    throw Error('Unexpected Codex executable. Check the pinned version.')
  execFileSync('/usr/bin/codesign', [
    '--verify',
    '--strict',
    '-R=anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"',
    file,
  ])
}

export async function prepareHelpers() {
  const names = Object.keys(sha256)
  for (const name of names) await prepareHelper(name)
  return names
}
async function prepareHelper(name) {
  const relative = 'vendor/aarch64-apple-darwin/bin/' + name
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw Error('This release targets Apple Silicon.')
  const work = resolve('work/codex-runtime')
  mkdirSync(work, { recursive: true })
  const out = join(work, name)
  if (!existsSync(out) || (await digest(out, 'sha256', 'hex')) !== sha256[name]) {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
    const local = join(root, '@openai/codex-darwin-arm64', relative)
    if (existsSync(local) && (await digest(local, 'sha256', 'hex')) === sha256[name])
      copyFileSync(local, out)
    else {
      const file = join(work, archive)
      if (!existsSync(file) || (await digest(file, 'sha512', 'base64')) !== sha512)
        execFileSync(
          '/usr/bin/curl',
          [
            '--fail',
            '--silent',
            '--show-error',
            '--proto',
            '=https',
            '--max-time',
            '240',
            '--output',
            file,
            'https://registry.npmjs.org/@openai/codex/-/' + archive,
          ],
          { stdio: 'inherit' },
        )
      if ((await digest(file, 'sha512', 'base64')) !== sha512)
        throw Error('Failed to verify Codex package integrity.')
      execFileSync('/usr/bin/tar', [
        '-xzf',
        file,
        '-C',
        work,
        '--strip-components',
        '4',
        'package/' + relative,
      ])
    }
    chmodSync(out, 0o755)
  }
  await verifyHelper(out)
}

export function addNotices(contents) {
  const destination = join(contents, 'Resources', 'Licences')
  mkdirSync(destination, { recursive: true })
  for (const name of ['LICENSE', 'NOTICE']) {
    const file = 'codex-' + name + '.txt'
    if (
      !readFileSync('tools/notices/' + file, 'utf8').includes(
        name === 'NOTICE' ? 'OpenAI' : 'Apache License',
      )
    )
      throw Error('Missing Codex ' + name)
    copyFileSync('tools/notices/' + file, join(destination, file))
  }
  for (const name of ['LICENSE', 'LICENSES.chromium.html'])
    copyFileSync(
      join(contents, '../..', name),
      join(destination, name === 'LICENSE' ? 'Electron-LICENSE.txt' : name),
    )
}
