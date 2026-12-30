import assert from 'node:assert/strict'
import test from 'node:test'
import { documents } from '../desktop/launch.cjs'

test('file manager and CLI launches resolve paths, preserve order and deduplicate', () => {
  const args = [
    '--inspect=0',
    '--title=skip.pdf',
    './two words.PDF',
    '/tmp/first.html',
    'file:///tmp/first.html',
    'file:///tmp/na%C3%AFve%20article.htm',
    '--',
    '-notes.Pdf',
    '/tmp/missing.txt',
  ]
  assert.deepEqual(
    [...documents(args, '/home/test')],
    ['/home/test/two words.PDF', '/tmp/first.html', '/tmp/naïve article.htm', '/home/test/-notes.Pdf'],
  )
})

test('only local documents pass from a second instance', () => {
  const args = [
    'https://example.com/paper.pdf',
    'file://example.com/paper.pdf',
    'file:///bad%2fpath.pdf',
    'file:///tmp/foo%00.pdf',
    null,
    42,
    {},
    'notes.txt',
    '/tmp/guide.pdf',
  ]
  assert.deepEqual([...documents(args)], ['/tmp/guide.pdf'])
})
