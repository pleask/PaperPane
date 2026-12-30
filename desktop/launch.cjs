'use strict'
const { resolve } = require('node:path')
const { fileURLToPath } = require('node:url')

const supported = (name) => typeof name === 'string' && /\.(?:pdf|html?)$/i.test(name)

// File managers normally supply absolute paths. The CLI may also receive
// relative names or an escaped local file URL. Never fetch a remote URL.
function documents(args, cwd = process.cwd()) {
  const files = new Set()
  let options = true
  for (let name of args) {
    if (typeof name !== 'string') continue
    if (name === '--' && options) {
      options = false
      continue
    }
    if (options && name.startsWith('-')) continue
    if (/^file:\/\//i.test(name)) {
      try {
        name = fileURLToPath(name)
      } catch {
        continue
      }
    } else if (/^[a-z][a-z\d+.-]*:\/\//i.test(name)) continue
    if (supported(name) && !name.includes('\0')) files.add(resolve(cwd, name))
  }
  return files
}
module.exports = { documents, supported }
