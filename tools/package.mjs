import { desktopFiles } from './runtime-files.mjs'
import { prepareHelpers, verifyHelper, addNotices } from './codex-runtime.mjs'
import { packager } from '@electron/packager'
import { createCanvas } from '@napi-rs/canvas'
import { readFileSync, cpSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { makeDeb } from './debian.mjs'

const linux = process.platform === 'linux'
const helpers = await prepareHelpers()
const base = resolve('work/package'),
  app = join(base, 'app'),
  iconset = join(base, 'PaperPane.iconset')
rmSync(base, { recursive: true, force: true })
mkdirSync(app, { recursive: true })
mkdirSync(iconset, { recursive: true })
// Only the reader and demo are shipped, never the current book, tests or local reading state.
cpSync('dist', join(app, 'dist'), { recursive: true })
mkdirSync(join(app, 'desktop'))
for (const file of desktopFiles) cpSync(join('desktop', file), join(app, 'desktop', file))
const { name, productName, desktopName, version, description, main, devDependencies } = JSON.parse(
  readFileSync('package.json', 'utf8'),
)
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify({ name, productName, desktopName, version, description, main }),
)
for (const pt of [16, 32, 128, 256, 512])
  for (const density of [1, 2]) {
    const size = pt * density,
      canvas = createCanvas(size, size),
      c = canvas.getContext('2d')
    c.scale(size / 1024, size / 1024)
    const gradient = c.createLinearGradient(160, 50, 860, 940)
    gradient.addColorStop(0, '#75617e')
    gradient.addColorStop(0.7, '#504257')
    gradient.addColorStop(1, '#3f3446')
    c.beginPath()
    c.roundRect(96, 96, 832, 832, 184)
    c.fillStyle = gradient
    c.shadowColor = '#342a3644'
    c.shadowOffsetY = 13
    c.shadowBlur = 22
    c.fill()
    c.strokeStyle = '#ffffff42'
    c.lineWidth = 6
    c.stroke()
    c.shadowColor = '#342a3644'
    c.shadowOffsetY = 11
    c.shadowBlur = 15
    c.beginPath()
    c.moveTo(245, 269)
    c.lineTo(414, 269)
    c.bezierCurveTo(459, 269, 491, 287, 491, 330)
    c.lineTo(491, 762)
    c.bezierCurveTo(462, 726, 444, 716, 401, 716)
    c.lineTo(245, 716)
    c.closePath()
    c.fillStyle = '#f2f0e9'
    c.fill()
    c.beginPath()
    c.moveTo(539, 313)
    c.lineTo(775, 244)
    c.lineTo(775, 670)
    c.lineTo(539, 761)
    c.closePath()
    c.fillStyle = '#d5c4da'
    c.fill()
    c.beginPath()
    c.moveTo(539, 268)
    c.lineTo(775, 268)
    c.lineTo(775, 352)
    c.lineTo(539, 445)
    c.closePath()
    c.fillStyle = '#ffb074'
    c.fill()
    writeFileSync(
      join(iconset, 'icon_' + pt + 'x' + pt + (density === 2 ? '@2x' : '') + '.png'),
      canvas.toBuffer('image/png'),
    )
  }
const icon = linux ? join(iconset, 'icon_512x512.png') : join(base, 'PaperPane.icns')
if (!linux) execFileSync('iconutil', ['-c', 'icns', '-o', icon, iconset])
const [result] = await packager({
  dir: app,
  name: productName,
  out: resolve('release', version),
  platform: process.platform,
  arch: process.arch,
  electronVersion: devDependencies.electron,
  overwrite: true,
  prune: false,
  asar: true,
  // Verify the cached archive with the checksums shipped in the pinned Electron package.
  download: { checksums: JSON.parse(readFileSync('node_modules/electron/checksums.json', 'utf8')) },
  ...(linux
    ? { executableName: name }
    : {
        icon,
        appBundleId: 'local.paperpane.reader',
        appCategoryType: 'public.app-category.productivity',
        darwinDarkModeSupport: true,
        extendInfo: {
          CFBundleDocumentTypes: [
            {
              CFBundleTypeName: 'PDF Document',
              CFBundleTypeRole: 'Viewer',
              LSHandlerRank: 'Alternate',
              LSItemContentTypes: ['com.adobe.pdf'],
            },
            {
              CFBundleTypeName: 'Saved webpage',
              CFBundleTypeRole: 'Viewer',
              LSHandlerRank: 'Alternate',
              LSItemContentTypes: ['public.html'],
            },
          ],
          NSHighResolutionCapable: true,
          NSHumanReadableCopyright: 'PaperPane · Mac beta',
        },
      }),
})
const bundle = join(result, productName + '.app')
const contents = linux ? result : join(bundle, 'Contents')
addNotices(contents)
// Sign the Electron tree before adding the original signed third-party
// helpers. Re-seal only the outer bundle so we preserve OpenAI's signature.
if (!linux) execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' })
const bin = join(linux ? join(result, 'resources') : contents, 'Helpers')
mkdirSync(bin, { recursive: true })
for (const name of helpers) cpSync(join('work/codex-runtime', name), join(bin, name))
if (!linux) execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'inherit' })
for (const name of helpers) await verifyHelper(join(bin, name))
if (linux) {
  cpSync(icon, join(result, 'resources', 'paperpane.png'))
  const deb = makeDeb({
    name,
    productName,
    description,
    version,
    out: result,
    icon,
    mimeTypes: ['application/pdf', 'text/html'],
  })
  const digest = createHash('sha256').update(readFileSync(deb)).digest('hex')
  writeFileSync(deb + '.sha256', digest + '  ' + basename(deb) + '\n')
  console.log('Debian installer ready:', deb)
} else {
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' })
  console.log('Verified local macOS build:', bundle)
}
