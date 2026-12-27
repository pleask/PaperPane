import { createCanvas } from '@napi-rs/canvas'
import { writeFileSync, mkdirSync } from 'node:fs'

// Finder adds the actual app and Applications alias. Coordinates are in
// points and match tools/dmg.py. Supply native and Retina resolutions.
mkdirSync('work/installer', { recursive: true })
for (const scale of [1, 2]) {
  const canvas = createCanvas(624 * scale, 386 * scale)
  const c = canvas.getContext('2d')
  c.scale(scale, scale)
  const plum = '#504257',
    muted = '#645867'
  c.fillStyle = '#F2F0E9'
  c.fillRect(0, 0, 624, 386)
  c.fillStyle = plum
  c.textAlign = 'center'
  c.font = '32px Georgia'
  c.fillText('PaperPane', 312, 60)
  c.font = '15px Helvetica Neue, Helvetica, sans-serif'
  c.fillStyle = muted
  c.fillText('Drag PaperPane into Applications, then open it there.', 312, 94)
  c.strokeStyle = plum
  c.lineWidth = 3.2
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.beginPath()
  c.moveTo(268, 194)
  c.lineTo(355, 194)
  c.moveTo(338, 177)
  c.lineTo(355, 194)
  c.lineTo(338, 211)
  c.stroke()
  c.fillStyle = '#C4BBC1'
  c.fillRect(45, 299, 534, 1)
  c.font = '500 13px Helvetica Neue, Helvetica, sans-serif'
  c.fillStyle = plum
  c.fillText('Mac beta    ·    Apple silicon    ·    macOS 13 or later', 312, 330)
  c.fillStyle = muted
  c.font = '13px Helvetica Neue, Helvetica, sans-serif'
  c.fillText('If macOS blocks the first launch, review the app in Privacy & Security.', 312, 353)
  writeFileSync(
    'work/installer/paperpane' + (scale === 1 ? '' : '@2x') + '.png',
    canvas.toBuffer('image/png'),
  )
}
