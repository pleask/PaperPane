import { verifyBundle } from './verify-bundle.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { basename, resolve, join } from 'node:path'

const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const dmg = resolve('release', version, 'PaperPane-' + version + '-Mac-arm64.dmg')
const run = (command, args, opts = {}) => execFileSync(command, args, { stdio: 'inherit', ...opts })
if (!process.argv.includes('--check-only')) {
  const local = resolve('work/dmg-python/bin/dmgbuild')
  run(existsSync(local) ? local : 'dmgbuild', ['-s', 'tools/dmg.py', 'PaperPane', dmg])
}
run('/usr/bin/hdiutil', ['verify', '-quiet', dmg])
const folder = mkdtempSync(join(tmpdir(), 'PaperPane download '))
const mount = join(folder, 'Installer')
const testApp = join(folder, 'PaperPane.app')
mkdirSync(mount)
let mounted = false
try {
  run('/usr/bin/hdiutil', [
    'attach',
    '-readonly',
    '-nobrowse',
    '-noautoopen',
    '-quiet',
    '-mountpoint',
    mount,
    dmg,
  ])
  mounted = true
  assert.deepEqual(
    readdirSync(mount)
      .filter((f) => !f.startsWith('.'))
      .sort(),
    ['Applications', 'PaperPane.app'],
  )
  assert.equal(readlinkSync(join(mount, 'Applications')), '/Applications')
  assert.ok(existsSync(join(mount, '.DS_Store')))
  run('/usr/bin/ditto', [join(mount, 'PaperPane.app'), testApp])
  run('/usr/bin/hdiutil', ['detach', '-quiet', mount])
  mounted = false
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', testApp])
  const contents = join(testApp, 'Contents')
  // Electron can emulate both themes in development even if the shipped
  // bundle opts out of the Mac's appearance. Check the actual disk image.
  const aquaOnly = execFileSync(
    '/usr/bin/plutil',
    ['-extract', 'NSRequiresAquaSystemAppearance', 'raw', '-o', '-', join(contents, 'Info.plist')],
    { encoding: 'utf8' },
  ).trim()
  assert.equal(aquaOnly, 'false', 'The packaged app must follow the macOS appearance')
  await verifyBundle(join(contents, 'Resources'), join(contents, 'Helpers'), version)
  // A new profile, no package managers or developer binaries on PATH, no
  // inherited API keys. The sign-in URL goes to an in-process test handler.
  run(join(contents, 'MacOS', 'PaperPane'), ['--self-test', '--test-account'], {
    env: { HOME: folder, TMPDIR: tmpdir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8' },
    timeout: 45000,
  })
  console.log('Copied installation verified with the volume ejected.')
  const digest = createHash('sha256').update(readFileSync(dmg)).digest('hex')
  writeFileSync(dmg + '.sha256', digest + '  ' + basename(dmg) + '\n')
  console.log('DMG ready:', dmg)
} finally {
  if (mounted) run('/usr/bin/hdiutil', ['detach', '-quiet', mount])
  rmSync(folder, { recursive: true, force: true })
}
