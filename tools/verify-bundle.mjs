import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { listPackage, extractFile } from '@electron/asar'
import { desktopFiles } from './runtime-files.mjs'
import { verifyHelper } from './codex-runtime.mjs'

// Check the installed files extracted from either the disk image or the .deb.
export async function verifyBundle(res, bin, version) {
  assert.deepEqual(readdirSync(bin).sort(), ['codex', 'codex-code-mode-host'])
  for (const file of readdirSync(bin)) await verifyHelper(join(bin, file))
  for (const file of [
    'codex-LICENSE.txt',
    'codex-NOTICE.txt',
    'Electron-LICENSE.txt',
    'LICENSES.chromium.html',
  ])
    assert.ok(statSync(join(res, 'Licences', file)).size > 100)
  const asar = join(res, 'app.asar')
  const files = listPackage(asar)
  for (const file of files) {
    assert.match(file, /^\/(?:package\.json$|desktop(?:\/|$)|dist(?:\/|$))/)
    assert.doesNotMatch(file, /\/\.|(?:auth|library)\.json|\.log$|\.env|\.pem|\.key$|\.sqlite|\.map$/i)
  }
  assert.deepEqual(
    files.filter((f) => /\.pdf$/i.test(f)),
    ['/dist/guide.pdf'],
  )
  assert.deepEqual(extractFile(asar, 'dist/guide.pdf'), readFileSync('public/guide.pdf'))
  assert.equal(JSON.parse(extractFile(asar, 'package.json')).version, version)
  assert.deepEqual(
    files.filter((f) => f.startsWith('/desktop/')).sort(),
    desktopFiles.map((f) => '/desktop/' + f).sort(),
  )
  for (const item of desktopFiles)
    assert.deepEqual(extractFile(asar, 'desktop/' + item), readFileSync('desktop/' + item))
  assert.ok(!readFileSync(asar).includes(Buffer.from(process.cwd())))
}
