'use strict'
const { _electron } = require('playwright')
const { once } = require('node:events')

// Run an Electron entry point that performs its own checks and calls
// app.exit(). Use the same Electron launcher as the hidden-window suites.
module.exports = async function check(options) {
  const instance = await _electron.launch({
    ...options,
    colorScheme: null,
    timeout: 20000,
  })
  const child = instance.process()
  child.stdout.pipe(process.stdout)
  child.stderr.pipe(process.stderr)
  const timer = setTimeout(() => child.kill('SIGKILL'), 45000)
  try {
    if (child.exitCode === null && !child.signalCode) await once(child, 'exit')
    if (child.exitCode !== 0)
      throw Error('Electron check failed (' + (child.signalCode || child.exitCode) + ').')
  } finally {
    clearTimeout(timer)
  }
}
