import {
  chmodSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'

// Build as an ordinary user. dpkg-deb records root ownership in the archive.
export function makeDeb({
  name,
  productName,
  description,
  version,
  out,
  icon,
  mimeTypes,
  dependencies = [],
  mimeXml,
}) {
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch]
  if (!arch || process.platform !== 'linux') throw Error('Package on an x64 or arm64 Linux host.')
  const deb = resolve('release', version, `${name}_${version}_${arch}.deb`)
  const stage = mkdtempSync(resolve('work/debian-'))
  const prefix = '/opt/' + productName
  const write = (target, data) => {
    const file = join(stage, target)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
  }
  try {
    cpSync(out, join(stage, prefix), { recursive: true })
    mkdirSync(join(stage, 'usr/bin'), { recursive: true })
    symlinkSync(join(prefix, name), join(stage, 'usr/bin', name))
    const icons = join(stage, 'usr/share/icons/hicolor/512x512/apps')
    mkdirSync(icons, { recursive: true })
    cpSync(icon, join(icons, name + '.png'))
    if (mimeXml) write(`usr/share/mime/packages/${name}.xml`, mimeXml)
    write(
      `usr/share/applications/${name}.desktop`,
      `[Desktop Entry]
Type=Application
Name=${productName}
Comment=${description}
Exec=/usr/bin/${name} -- ${mimeTypes.some((m) => m.startsWith('x-scheme-handler/')) ? '%U' : '%F'}
Icon=${name}
Terminal=false
StartupWMClass=${name}
Categories=Office;
MimeType=${mimeTypes.join(';')};
`,
    )

    // Explicit modes keep the package usable even under a restrictive umask.
    const files = []
    let size = 0
    for (const relative of readdirSync(stage, { recursive: true })) {
      const file = join(stage, relative)
      const stat = lstatSync(file)
      if (stat.isSymbolicLink()) continue
      chmodSync(file, stat.isDirectory() || stat.mode & 0o111 ? 0o755 : 0o644)
      if (stat.isFile()) {
        files.push(relative)
        size += Math.ceil(stat.size / 1024)
      }
    }
    // Chromium's sandbox helper is used when user namespaces are unavailable.
    chmodSync(join(stage, prefix, 'chrome-sandbox'), 0o4755)
    const depends = [
      'libgtk-3-0',
      'libnss3',
      'libasound2t64 | libasound2',
      'libxss1',
      'libgbm1',
      'libxkbcommon0',
      'libatk-bridge2.0-0',
      'libdrm2',
      'libcups2',
      'libxrandr2',
      'libxdamage1',
      'libxfixes3',
      'libxcomposite1',
      'libxext6',
      'libx11-6',
      'libxcb1',
      'libdbus-1-3',
      'libudev1',
      'libatomic1',
      'xdg-utils',
      'shared-mime-info',
      'desktop-file-utils',
      'hicolor-icon-theme',
      ...dependencies,
    ]
    write(
      'DEBIAN/control',
      `Package: ${name}
Version: ${version}
Section: office
Priority: optional
Architecture: ${arch}
Maintainer: Local build <root@localhost>
Installed-Size: ${size}
Depends: ${depends.join(', ')}
Homepage: https://github.com/pleask/${productName}
Description: ${description}
`,
    )
    write('DEBIAN/md5sums', execFileSync('md5sum', files.sort(), { cwd: stage }))
    chmodSync(stage, 0o755)
    chmodSync(join(stage, 'DEBIAN'), 0o755)
    for (const file of ['control', 'md5sums']) chmodSync(join(stage, 'DEBIAN', file), 0o644)
    execFileSync('dpkg-deb', ['--root-owner-group', '-Zxz', '-z2', '--build', stage, deb], {
      stdio: 'inherit',
      // dpkg before 1.21.9 ignores this variable but rejects --threads-max.
      env: { ...process.env, DPKG_DEB_THREADS_MAX: '2' },
    })
    return deb
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
