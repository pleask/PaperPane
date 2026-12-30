import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, copyFileSync, chmodSync, createReadStream } from 'node:fs'
import { basename, join, resolve } from 'node:path'

// Pin the official npm archive and both executables for each architecture.
// The code-mode host supports web search. Voice and shell tools aren't needed.
const platform = process.platform + '-' + process.arch
const version = '0.179.0-' + platform
const archive = 'codex-' + version + '.tgz'
const builds = {
  'darwin-arm64': {
    target: 'aarch64-apple-darwin',
    sha512: 'JOzMa/uSwC1HH4qnyNtWF9Mr5cwjF1ZEyC+JlahIja13aBw8K1rEKdSJhYSUddG2aprUwlaIPHAtjs8QSQjnMg==',
    sha256: {
      codex: 'dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf',
      'codex-code-mode-host': '688664cd7a94fd10e14f5620356fef2114141ddd419e0da50c7d6aacffd332cf',
    },
  },
  'linux-x64': {
    target: 'x86_64-unknown-linux-musl',
    sha512: '4+3scHuHLyLkwveuIEifTvBeNJq+P66Y1S/e/b6DhJ07egobs0yjfLqDt4eLgrKHqGjjZOZGPC7D6ExlGWBMqA==',
    sha256: {
      codex: 'edfc602904a8b44824d8741ee1c38574ba880734157e17181de72aa56deac316',
      'codex-code-mode-host': 'f7d8d2508f4c757b712ba736579b95d3249b602245136760cd95770cd21d9fec',
    },
  },
  'linux-arm64': {
    target: 'aarch64-unknown-linux-musl',
    sha512: 'lC8ru79BqsM45MgS5GD7oRYKucRp7KrKrSPkk9WMecOZPJ2M9HQc/RAHn7kujvevS5UDQG1d+eBAExAvL9jTzg==',
    sha256: {
      codex: 'ee3d5dc0b4aa3dd3ad758d580b91dac0e88a464d24e49c4e506d965969bbf6ac',
      'codex-code-mode-host': 'daaa67b565c1e8480b94f6f23565c1d7e4cb349f11cb8f63fff37f8cee8e6e84',
    },
  },
}
if (!builds[platform]) throw Error('Unsupported Codex package target: ' + platform)
const { target, sha512, sha256 } = builds[platform]
async function digest(file, algorithm, format) {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest(format)
}
export async function verifyHelper(file) {
  if ((await digest(file, 'sha256', 'hex')) !== sha256[basename(file)])
    throw Error('Unexpected Codex executable. Check the pinned version.')
  if (process.platform === 'darwin')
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
  const relative = 'vendor/' + target + '/bin/' + name
  const work = resolve('work/codex-runtime')
  mkdirSync(work, { recursive: true })
  const out = join(work, name)
  if (!existsSync(out) || (await digest(out, 'sha256', 'hex')) !== sha256[name]) {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
    const local = join(root, '@openai/codex-' + platform, relative)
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
  const linux = process.platform === 'linux'
  const destination = join(contents, linux ? 'resources' : 'Resources', 'Licences')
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
      join(contents, linux ? '.' : '../..', name),
      join(destination, name === 'LICENSE' ? 'Electron-LICENSE.txt' : name),
    )
}
