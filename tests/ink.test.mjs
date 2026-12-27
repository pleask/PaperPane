import assert from 'node:assert/strict'
import test from 'node:test'
import { inkMask } from '../src/clips.ts'

test('paper colours are excluded without losing marks on cream, white and dark pages', () => {
  for (const paper of [
    [242, 240, 233],
    [255, 255, 255],
    [41, 36, 51],
  ]) {
    const pixels = new Uint8ClampedArray(80 * 100 * 4)
    for (let i = 0; i < 80 * 100; i++) pixels.set([...paper, 255], i * 4)
    pixels.set([80, 66, 87, 255], 4 * 4012)
    pixels.set([234, 229, 231, 255], 4 * 4013)
    pixels.set([0, 0, 0, 255], 4 * 4014)
    const mask = inkMask(pixels, 80, 100)
    assert.equal(
      mask.ink.reduce((a, b) => a + b),
      3,
    )
    assert.equal(mask.ink[4012], 1)
  }
})
