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
]) {
  const name = dep.replace('/', '-')
  const value = readFileSync('node_modules/' + dep + '/LICENSE', 'utf8')
  writeFileSync('dist/licenses/' + name + '.txt', value)
}
