'use strict'
// Shared with the companion app. No publisher, catalogue or search provider
// grants an exception to these checks, including on redirects.
const { BlockList, isIP } = require('node:net')
// Site membership carries no authority. Apply the same restrictions to a
// lead from a search service, a catalogue, a redirect or publication metadata.
function publicURL(value, base) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 2048 ||
    /[\s\\\p{Cc}\p{Cf}]/u.test(value) ||
    (!base && !/^https:\/\//i.test(value))
  )
    return
  try {
    const url = new URL(value, base)
    const host = url.hostname
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      isIP(host) ||
      host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,}|xn--[a-z0-9-]{2,59})$/i.test(host) ||
      /(?:^|\.)(?:localhost|local|internal|onion|intranet|lan|home|invalid|test|localdomain|arpa)$/.test(
        host,
      ) ||
      /^(?:auth|accounts|sso|vpn|mail|login|intranet|admin|private)\./.test(host)
    )
      return
    const path = decodeURIComponent(url.pathname)
    if (
      /[\p{Cc}\p{Cf}<>\\?#]|%[a-f0-9]{2}/iu.test(path) ||
      /\/(?:login|log[-_]?out|signin|signout|sso|oauth|auth|account|settings|admin|redirect|unsubscribe|subscribe|register|signup|pay|checkout|delete|reset|private|internal|upload|edit|credentials?|tokens?)(?:[/.]|$)|\.(?:exe|dmg|pkg|zip|gz|svg|js|mp[34]|jpe?g|png|woff2?)$/i.test(
        path,
      )
    )
      return
    for (const [key, val] of [...url.searchParams]) {
      if (/^utm_|^(?:track|tracking|gclid|fbclid|mc_cid|mc_eid|googsrc)$/i.test(key)) {
        url.searchParams.delete(key)
        continue
      }
      if (
        !key ||
        key.length > 100 ||
        val.length > 320 ||
        url.searchParams.getAll(key).length > 1 ||
        /(?:token|passw|authorization|^auth(?:entication)?$|secret|credential|signature|session|api[-_]?key|^key$|^sig$|^code$|redirect|^return|^url$|^email$|^next$|^x-amz-|^x-goog-)/i.test(
          key,
        ) ||
        /[\p{Cc}\p{Cf}\\@<>]|(?:^|:)\/\//u.test(key) ||
        /[\p{Cc}\p{Cf}\\@<>]|(?:^|:)\/\//u.test(val)
      )
        return
    }
    url.hash = ''
    return url.href
  } catch {
    return
  }
}
const reserved = new BlockList()
for (const network of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20',
]) {
  const [address, bits] = network.split('/')
  reserved.addSubnet(address, Number(bits), isIP(address) === 6 ? 'ipv6' : 'ipv4')
}
function publicAddress({ address, family }) {
  if (typeof address !== 'string' || family !== isIP(address) || address.includes('%')) return false
  if (family === 4) return !reserved.check(address)
  return family === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !reserved.check(address, 'ipv6')
}

module.exports = { publicURL, publicAddress }
