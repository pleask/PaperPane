import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readlinkSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { verifyBundle } from '../tools/verify-bundle.mjs'
import check from './electron-check.cjs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch]
if (process.platform !== 'linux' || !arch) throw Error('Run this test on a Linux build machine.')
const dir = resolve('release', version)
const deb = 'paperpane_' + version + '_' + arch + '.deb'
const run = (exe, args, cwd = dir) => execFileSync(exe, args, { cwd, encoding: 'utf8' })
const folder = mkdtempSync(resolve('work/deb-test-'))
try {
  run('sha256sum', ['-c', deb + '.sha256'])
  const contents = run('dpkg-deb', ['-c', deb])
  assert.match(contents, /^-rwsr-xr-x root\/root .* \.\/opt\/PaperPane\/chrome-sandbox$/m)
  assert.match(contents, /^-rwxr-xr-x root\/root .* \.\/opt\/PaperPane\/paperpane$/m)
  run('dpkg-deb', ['-R', deb, folder])
  run('md5sum', ['--quiet', '-c', 'DEBIAN/md5sums'], folder)
  assert.equal(readlinkSync(join(folder, 'usr/bin/paperpane')), '/opt/PaperPane/paperpane')
  const desktop = join(folder, 'usr/share/applications/paperpane.desktop')
  run('desktop-file-validate', [desktop])
  assert.match(readFileSync(desktop, 'utf8'), /^Exec=\/usr\/bin\/paperpane -- %F$/m)
  assert.ok(statSync(join(folder, 'usr/share/icons/hicolor/512x512/apps/paperpane.png')).size > 100)
  const app = join(folder, 'opt/PaperPane')
  const resources = join(app, 'resources')
  await verifyBundle(resources, join(resources, 'Helpers'), version)
  console.log('Verified Debian files, desktop entry, sandbox permissions and Codex helpers.')
  // Use only the bundled executable in an isolated profile. No browser opens.
  const env = { HOME: folder, TMPDIR: folder, LANG: 'C.UTF-8', PATH: '/usr/bin:/bin' }
  for (const key of ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'])
    if (process.env[key]) env[key] = process.env[key]
  await check({
    executablePath: join(app, 'paperpane'),
    args: [
      '--self-test',
      '--test-account',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      // On a virtual display a hidden window can still receive just one
      // animation frame per second. PDF.js yields between drawing batches.
      '--disable-frame-rate-limit',
    ],
    env,
  })
} finally {
  rmSync(folder, { recursive: true, force: true })
}
