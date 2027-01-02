'use strict'
const https = require('node:https')
const dns = require('node:dns')
const { publicURL, publicAddress } = require('./public-policy.cjs')
const { Readable } = require('node:stream')

function publicPage(value, base) {
  const url = publicURL(value, base)
  if (!url) return
  const path = decodeURIComponent(new URL(url).pathname)
  if (
    /\/(?:api|search|cgi-bin|downloads?|form|config)(?:[/.]|$)|\.(?:pdf|xml|json|csv|docx?)$/i.test(path)
  )
    return
  return url
}

// DNS and the TLS socket share the same lookup. A DNS preflight followed
// by a separate request would leave a window for address changes.
function publicLookup(host, options, callback) {
  dns.lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error)
    const allowed = addresses.filter(publicAddress)
    if (!allowed.length) return callback(Error('No public research site found.'))
    if (options.all) return callback(null, allowed)
    callback(null, allowed[0].address, allowed[0].family)
  })
}
// No browser session, cookies, referer or system proxy credentials. Each
// redirect goes back through getPage and a new address check.
function publicRequest(url, { signal, headers }) {
  // Even a caller with a broken parser cannot turn this into a private
  // request. No ambient session, referer, credentials or automatic redirects.
  url = publicURL(url)
  if (!url) return Promise.reject(Error('Unsafe public source.'))
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        signal,
        headers: Object.fromEntries(
          Object.entries(headers || {}).filter(([k]) =>
            /^(?:accept|user-agent|accept-encoding|accept-language)$/i.test(k),
          ),
        ),
        lookup: publicLookup,
        agent: false,
        rejectUnauthorized: true,
      },
      (res) => {
        try {
          const status = res.statusCode
          const body = status === 200 ? Readable.toWeb(res) : null
          if (!body) res.destroy()
          resolve(new Response(body, { status, headers: res.headers }))
        } catch (error) {
          res.destroy()
          reject(error)
        }
      },
    )
    request.on('error', reject)
  })
}

// Inject the transport for deterministic tests. All production paths use
// publicRequest, including the first connection and every redirect.
function lookupRequest(signal) {
  return (url, options) => {
    signal?.throwIfAborted()
    return publicRequest(url, {
      ...options,
      signal: signal ? AbortSignal.any([signal, options.signal].filter(Boolean)) : options.signal,
    })
  }
}
module.exports = { publicURL, publicPage, publicRequest, publicLookup, lookupRequest }
