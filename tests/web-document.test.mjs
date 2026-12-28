import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WebDocument } from '../src/webDocument.ts'
import { find, PassageIndex } from '../src/core.ts'
import { newNote, sourceLabel, anchors, notePages } from '../src/notes.ts'
import { folderItems, importedNote } from '../src/folderNotes.ts'
import { resolveNoteJump } from '../src/noteJump.ts'
import { compact } from '../desktop/companion.cjs'

const node = (tag, children, attrs) => ({ tag, children, attrs })
const article = (...nodes) => new WebDocument(Buffer.from(JSON.stringify({ nodes })))
const book = (web) => ({
  id: 'article',
  name: 'paper.html',
  title: 'Example',
  contentId: 'a'.repeat(64),
  stamp: 51,
  snapshot: true,
  ready: true,
  sheets: [web.sheet],
  imported: [],
  web,
})
function flatten(nodes) {
  return nodes.flatMap((n) => (typeof n === 'string' ? [] : [n, ...flatten(n.children)]))
}

test('an article has one stable text owner per logical row, with inline content and heading depth', () => {
  const web = article(
    node('h2', ['Saved essay']),
    node('div', [
      'An ',
      node('em', ['inline']),
      ' term.',
      node('p', ['First', node('br'), 'second']),
      'A tail.',
    ]),
    node(
      'section',
      [
        node('h3', ['Results']),
        node('table', [node('tr', [node('td', ['Signal']), node('td', ['4'])])]),
      ],
      { 'data-pp-anchor': 'résultats' },
    ),
    node('figure', [node('img', undefined, { alt: 'diagram' }), node('figcaption', ['A figure'])]),
  )
  const rows = web.sheet.rows
  assert.deepEqual(
    rows.map((r) => r.text),
    [
      'Saved essay',
      'An inline term.',
      'First',
      'second',
      'A tail.',
      'Results',
      'Signal',
      '4',
      '',
      'A figure',
    ],
  )
  const owners = flatten(web.nodes).filter((n) => n.attrs['data-pp-row'] !== undefined)
  assert.deepEqual(
    owners.map((n) => Number(n.attrs['data-pp-row'])),
    rows.map((_, i) => i),
  )
  assert.equal(web.anchors.get('résultats'), web.outline[1])
  assert.deepEqual(
    web.outline.map((n) => n.depth),
    [0, 1],
  )
  for (const [i, r] of rows.entries()) assert.equal(web.rowAt(r.y), i)
  assert.equal(web.rowAt(1), rows.length - 1)
  assert.equal(web.rowAt(-0.03), 0)
  assert.equal(find([web.sheet], 'inline term')[0].y, rows[1].y)
  assert.match(new PassageIndex([web.sheet]).rank('signal')[0].snippet, /Results Signal 4/)
  assert.throws(() => article('  ', node('div')), /no readable content/)
})
test('a clipped list retains the original item numbers, text style and bounds', () => {
  const items = [
    node('li', ['first']),
    node('li', ['second'], { value: '7' }),
    node('li', [node('em', ['third'])]),
    node('li', ['last']),
  ]
  const web = article(node('ol', items, { start: '5' }))
  const list = web.excerpt(2, 3)[0]
  assert.equal(list.attrs.start, '8')
  assert.equal(list.children.length, 1)
  assert.equal(list.children[0].children[0].tag, 'em')
  assert.equal(list.children[0].attrs['data-pp-row'], '2')
  assert.equal(web.nodes[0].attrs.start, '5')
  const reversed = article(
    node(
      'ol',
      items.map((n) => node('li', n.children)),
      { reversed: '' },
    ),
  )
  assert.equal(reversed.excerpt(1, 2)[0].attrs.start, '3')
  assert.deepEqual(web.excerpt(2, 2), [])
})
test('selector-specific highlights recover DOM offsets despite inline whitespace and repeated words', () => {
  const row = '   We  predict   '
  const web = article(
    node('p', ['the answer.']),
    node('p', [row, node('strong', ['the answer.'])], { 'data-pp-marks': 'ZOTERO01 ZOTERO02' }),
    node('span', undefined, { 'data-pp-anchor': 'end', 'data-pp-marks': 'ZOTERO03' }),
    node('p', ['The end.']),
  )
  assert.equal(web.locate('the answer.'), undefined)
  assert.equal(web.locate('The end.', 'MISSING1'), undefined)
  const [box] = web.locate('the answer.', 'ZOTERO01')
  assert.equal(Math.round(box.x * web.sheet.rows[1].text.length), row.length)
  assert.equal(Math.round(box.w * web.sheet.rows[1].text.length), 'the answer.'.length)
  assert.equal(web.marks.get('ZOTERO02').y, box.y)
  assert.equal(web.locate('', 'ZOTERO03')[0].y, web.anchors.get('end').y)
  const doc = book(web)
  const mark = { selector: 'p:nth-child(2)', key: 'ZOTERO01', highlight: true, quote: 'the answer.' }
  doc.imported.push(importedNote(doc, mark, 0, [box]))
  const { to } = resolveNoteJump(doc, {
    sha256: doc.contentId,
    page: 0,
    annotation: { kind: 'zotero', key: mark.key },
  })
  assert.equal(to.noteId, 'zotero/article/ZOTERO01')
  assert.equal(to.y, box.y)
  assert.equal(sourceLabel(doc.imported[0]), 'Saved webpage')
})
test('new HTML annotations preserve their layout through folder storage even for non-unique text', () => {
  const doc = book(article(node('p', ['Repeated']), node('p', ['Repeated'])))
  const box = { x: 0, y: 0.5, w: 1, h: 0.5 }
  const note = newNote(
    doc,
    doc.id,
    { page: 0, y: box.y, kind: 'passage', label: 'Selection', boxes: [box] },
    'Repeated',
  )
  const stored = compact(note)
  assert.equal(stored.to.layout, 'html')
  assert.equal(sourceLabel(note), 'Saved webpage')
  doc.folder = { notes: [{ ...stored, owner: 'b'.repeat(24), mine: true }] }
  const [reopened] = folderItems(doc)
  assert.deepEqual(reopened.to.boxes, [box])
})
test('existing private and shared printed notes relocate by unique quote, never by printed page number', () => {
  const doc = book(
    article(
      node('p', ['Start here.']),
      node('p', ['Found the  phrase']),
      node('p', ['over two paragraphs.']),
      node('p', ['Found again.']),
    ),
  )
  const note = {
    id: 'local',
    source: doc.id,
    stamp: doc.stamp,
    context: doc.id,
    quote: 'the phrase\nover two',
    to: { page: 8, y: 0.5, kind: 'passage', label: 'Old quote' },
  }
  const [moved] = anchors([note], new Map([[doc.id, doc]]))
  assert.equal(moved.to.page, 0)
  assert.deepEqual(
    moved.to.boxes.map((r) => r.y),
    [0.25, 0.5],
  )
  assert.equal(note.to.page, 8)
  const owner = 'b'.repeat(24)
  doc.folder = { notes: [{ ...note, owner, mine: true }] }
  const target = { sha256: doc.contentId, page: 8, annotation: { kind: 'folder', owner, key: note.id } }
  assert.equal(resolveNoteJump(doc, target).to.y, 0.25)
  doc.folder.notes[0].quote = 'Found'
  const [unplaced] = folderItems(doc)
  assert.equal(sourceLabel(unplaced), 'Original position unavailable')
  assert.deepEqual(notePages(unplaced.to), [])
  const missing = resolveNoteJump(doc, target)
  assert.equal(missing.to, undefined)
  assert.match(missing.notice, /saved webpage/)
})

test('only trusted paper identifiers become citation leads and each linked span stays precise', () => {
  const first = node('a', ['a ', node('em', ['study'])], { href: 'https://arxiv.org/abs/2010.11929' })
  const second = node('a', ['the same article'], { href: 'https://arxiv.org/pdf/2010.11929.pdf' })
  const web = article(
    node('p', ['Read ', first, ' here or ', second, '.']),
    node('p', [node('a', ['cited DOI'], { href: 'https://doi.org/10.1038/abc123' })]),
    node('p', [
      node('a', ['internal'], { href: '#local' }),
      node('a', ['unknown'], { href: 'https://arxiv.org.example.com/pdf/2010.11929' }),
    ]),
  )
  assert.equal(web.sheet.links.length, 3)
  assert.equal(web.citations.length, 2)
  assert.equal(web.citations[0].publication.url, 'https://arxiv.org/pdf/2010.11929')
  assert.equal(web.citations[1].doi, '10.1038/abc123')
  const [a, b] = web.sheet.links
  assert.equal(a.to, b.to)
  const sentence = web.sheet.rows[0].text
  const span = ({ rect: { x, w } }) =>
    sentence.slice(Math.round(x * sentence.length), Math.round((x + w) * sentence.length))
  assert.equal(span(a), 'a study')
  assert.equal(span(b), 'the same article')
})

test('Find highlights each occurrence inside a long paragraph and treats punctuation literally', () => {
  const web = article(
    node('p', ['   A  sentence.  '.repeat(2000), 'One [a+b]? Two ', node('em', ['[A+b]?']), ' Three.']),
    node('p', ['Next line.']),
  )
  const hits = web.find('[A+b]?')
  assert.equal(hits.length, 2)
  assert.notEqual(hits[0].key, hits[1].key)
  assert.ok(hits[0].x < hits[1].x)
  const text = web.sheet.rows[0].text
  for (const hit of hits) {
    const box = hit.boxes[0]
    const matched = text.slice(
      Math.round(box.x * text.length),
      Math.round((box.x + box.w) * text.length),
    )
    assert.equal(matched.toLowerCase(), '[a+b]?')
    assert.ok(hit.snippet.includes(matched))
  }
  assert.equal(web.find('sentence').length, 180)
  assert.equal(web.find('Three.\nNext')[0].boxes.length, 2)
  assert.equal(web.find('   ').length, 0)
})
