'use strict'

const http = require('node:http')
const https = require('node:https')
const { StringDecoder } = require('node:string_decoder')

const local = new Set(['localhost', '127.0.0.1', '[::1]'])
function endpoint(value, loopbackOnly = false) {
  let url
  try {
    if (
      typeof value !== 'string' ||
      !/^https?:\/\/[^/]/i.test(value) ||
      value.length > 512 ||
      /[\s\\?#@]/.test(value)
    )
      throw Error()
    url = new URL(value)
    if (url.username || url.password || !url.hostname) throw Error()
  } catch {
    throw Error('Enter a server base URL without a username, password, query or fragment.')
  }
  if (local.has(url.hostname)) {
    // A name in a hosts file may have been remapped. Do not resolve it via DNS.
    if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  } else {
    if (loopbackOnly) throw Error('Ollama must run on this computer. Use a localhost address.')
    if (url.protocol !== 'https:') throw Error('Use HTTPS for any server outside this computer.')
  }
  return url.href.replace(/\/+$/, '')
}

function requestError(status) {
  if (status === 401 || status === 403) return 'Access denied. Check the API key and model permissions.'
  if (status === 404) return 'Model or endpoint not found. Check the server address and model ID.'
  if (status === 429) return 'The service reached its usage limit. Check your quota or try again later.'
  if (status === 413) return 'The model cannot fit this request. Try a smaller selection.'
  if (status >= 300 && status < 400) return 'Redirect blocked. Use the final server address.'
  if (status === 400 || status === 422)
    return 'Request rejected. Check model capabilities, context length and output format.'
  return 'The service returned an error (HTTP ' + status + ').'
}

// Each request has exactly one destination. Do not follow redirects, forward
// cookies or send local model requests to a proxy configured for cloud traffic.
// Error bodies and network diagnostics may contain prompts or credentials.
function exchange({ url, headers, body, signal, stream, limit = 2_000_000 }) {
  signal.throwIfAborted()
  const dest = new URL(url)
  const client = dest.protocol === 'https:' ? https : http
  if (client === http && (dest.protocol !== 'http:' || !local.has(dest.hostname)))
    throw Error('Refusing to send data over an insecure connection.')
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
  if (payload && payload.length > 8_000_000) throw Error('The model request is too large.')
  return new Promise((resolve, reject) => {
    const failed = () =>
      reject(Error('Couldn’t reach the service. Check the server and your connection.'))
    let req
    try {
      req = client.request(
        dest,
        {
          signal,
          method: payload ? 'POST' : 'GET',
          ...(local.has(dest.hostname) && { agent: false }),
          headers: {
            Accept: stream
              ? 'text/event-stream, application/x-ndjson, application/json'
              : 'application/json',
            ...(payload && { 'Content-Type': 'application/json', 'Content-Length': payload.length }),
            ...headers,
          },
        },
        (res) => {
          res.on('error', failed)
          res.on('aborted', failed)
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(Error(requestError(res.statusCode)))
            res.destroy()
            return
          }
          let count = 0,
            pending = ''
          const decoder = new StringDecoder('utf8')
          const streaming =
            stream && /event-stream|ndjson|json-seq/i.test(res.headers['content-type'] || '')
          function line(raw) {
            const s = raw.trim()
            if (!s || s.startsWith(':') || /^(event|id|retry):/.test(s)) return
            const data = s.replace(/^data:\s*/, '')
            if (data && data !== '[DONE]') stream(JSON.parse(data))
          }
          const invalid = () => {
            reject(Error('The service sent an invalid response.'))
            res.destroy()
          }
          res.on('data', (chunk) => {
            count += chunk.length
            if (count > limit) {
              reject(Error('The service returned too much data.'))
              res.destroy()
              return
            }
            pending += decoder.write(chunk)
            if (streaming) {
              const lines = pending.split('\n')
              pending = lines.pop()
              try {
                for (const raw of lines) line(raw)
              } catch {
                invalid()
              }
            }
          })
          res.on('end', () => {
            try {
              pending += decoder.end()
              if (streaming) {
                line(pending)
                resolve(undefined)
              } else resolve(JSON.parse(pending))
            } catch {
              invalid()
            }
          })
        },
      )
      req.on('error', failed)
      req.end(payload)
    } catch {
      req?.destroy()
      failed()
    }
  })
}
module.exports = { endpoint, exchange }
