import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, PDFName, degrees } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { pageAnnotations } from '../src/annotate.ts'
import { appendAnnotations } from '../src/pdfNotes.ts'

test('export preserves links, cropped pages, rotation and multi-line highlight comments', async () => {
  const input = await PDFDocument.create()
  const marks = []
  for (const rotation of [0, 90, 180, 270]) {
    const p = input.addPage([530, 730])
    p.setCropBox(15, 30, 480, 660)
    p.setRotation(degrees(rotation))
    p.node.addAnnot(
      input.context.register(
        input.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [200, 200, 300, 220],
          Dest: [p.ref, 'Fit'],
        }),
      ),
    )
  }
  const original = await input.save()
  const before = await getDocument({ data: original.slice(), verbosity: 0 }).promise
  try {
    for (let i = 0; i < 4; i++) {
      const p = await before.getPage(i + 1)
      const view = p.getViewport({ scale: 1 })
      const note = {
        id: crypto.randomUUID(),
        text: 'Compare Δ and δ. 次の質問',
        colour: 'Lilac',
        to: {
          page: i,
          kind: 'passage',
          y: 0.25,
          boxes: [
            { x: 0.1, y: 0.25, w: 0.7, h: 0.02 },
            { x: 0.1, y: 0.29, w: 0.2, h: 0.02 },
          ],
        },
      }
      const figure = {
        ...note,
        id: crypto.randomUUID(),
        text: 'Check labels',
        to: { page: i, y: 0.35, kind: 'figure', label: 'Figure 2' },
      }
      const rows = pageAnnotations([note, figure, { ...note, deleted: 12 }], view)
      assert.equal(rows.length, 2)
      assert.equal(rows[0].quads.length, 16)
      const [x, y] = view.convertToViewportPoint(...rows[0].quads.slice(0, 2))
      assert.ok(Math.abs(x / view.width - 0.1) < 1e-6 && Math.abs(y / view.height - 0.25) < 1e-6)
      marks.push(...rows)
    }
    const bytes = await appendAnnotations(original, marks)
    const exported = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
    try {
      assert.equal(exported.numPages, 4)
      for (let i = 0; i < 4; i++) {
        const page = await exported.getPage(i + 1)
        assert.equal(page.rotate, i * 90)
        const [link, h, n] = await page.getAnnotations()
        assert.equal(link.subtype, 'Link')
        assert.equal(h.subtype, 'Highlight')
        assert.equal(h.contentsObj.str, 'Compare Δ and δ. 次の質問')
        assert.equal(h.quadPoints.length, 16)
        assert.equal(n.subtype, 'Text')
        assert.equal(n.contentsObj.str, 'Figure 2\n\nCheck labels')
        assert.ok(h.hasAppearance && n.hasAppearance)
      }
    } finally {
      await exported.loadingTask.destroy()
    }
  } finally {
    await before.loadingTask.destroy()
  }
})
test('an existing digital signature prevents the creation of a misleading annotated copy', async () => {
  const original = await PDFDocument.create()
  const signature = original.context.obj({
    Type: 'Sig',
    ByteRange: [0, 40, 120, 300],
    Contents: PDFName.of('Placeholder'),
  })
  original.context.register(signature)
  original.addPage([80, 100])
  await assert.rejects(appendAnnotations(await original.save(), []), /signed PDF/)
})
