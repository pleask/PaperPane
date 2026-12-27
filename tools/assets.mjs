import { cpSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
cpSync('public/guide.pdf', 'dist/guide.pdf')
for (const dir of ['cmaps', 'iccs', 'standard_fonts', 'wasm'])
  cpSync('node_modules/pdfjs-dist/' + dir, 'dist/' + dir, { recursive: true })
mkdirSync('dist/licenses', { recursive: true })
for (const dep of [
  'react',
  'react-dom',
  'scheduler',
  'lucide-react',
  '@fontsource-variable/inter',
  '@fontsource-variable/newsreader',
  'pdfjs-dist',
  'pdf-lib',
  '@pdf-lib/standard-fonts',
  '@pdf-lib/upng',
  'pako',
  'tslib',
]) {
  const name = dep.replace('/', '-')
  const ext =
    dep === 'tslib' ? '.txt' : dep === 'pdf-lib' || dep === '@pdf-lib/standard-fonts' ? '.md' : ''
  const value = readFileSync('node_modules/' + dep + '/LICENSE' + ext, 'utf8')
  writeFileSync('dist/licenses/' + name + '.txt', value)
}
