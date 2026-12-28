import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib'
import type { Annotation } from './annotate.ts'

export async function appendAnnotations(bytes: Uint8Array, marks: Annotation[]) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const ctx = doc.context
  if (
    ctx
      .enumerateIndirectObjects()
      .some(
        ([, obj]) =>
          obj instanceof PDFDict && obj.has(PDFName.of('ByteRange')) && obj.has(PDFName.of('Contents')),
      )
  )
    throw Error('Cannot rewrite a signed PDF')
  // The hidden links mark positions in our in-memory HTML print only.
  // They have no reading function in a PDF sent to another reader.
  for (const page of doc.getPages()) {
    const links = page.node.Annots()
    if (!links) continue
    for (let i = links.size() - 1; i >= 0; i--) {
      const ann = ctx.lookup(links.get(i))
      if (!(ann instanceof PDFDict)) continue
      const action = ctx.lookup(ann.get(PDFName.of('A')))
      if (!(action instanceof PDFDict)) continue
      const url = ctx.lookup(action.get(PDFName.of('URI')))
      if (
        (url instanceof PDFString || url instanceof PDFHexString) &&
        url.decodeText().startsWith('https://paperpane.invalid/mark/')
      ) {
        action.delete(PDFName.of('URI'))
        links.remove(i)
      }
    }
  }
  const transparency = ctx.register(ctx.obj({ Type: 'ExtGState', ca: 0.48, CA: 0.48, BM: 'Multiply' }))
  const number = (n: number) => n.toFixed(4)
  for (const mark of marks) {
    const { quads, rect, colour, text } = mark
    const page = doc.getPage(mark.page)
    const highlight = quads.length > 0
    const appearance = ['q', colour.map(number).join(' ') + ' rg']
    if (highlight) {
      appearance.push('/Opacity gs')
      for (let i = 0; i < quads.length; i += 8) {
        const p = (j: number) => number(quads[i + j]) + ' ' + number(quads[i + j + 1])
        appearance.push(p(0) + ' m', p(2) + ' l', p(6) + ' l', p(4) + ' l', 'h f')
      }
    } else {
      appearance.push(
        '0.4 0.3 0.4 RG 0.8 w 0.5 0.5 17 17 re B 4 12 m 14 12 l 4 9 m 14 9 l 4 6 m 11 6 l S',
      )
    }
    appearance.push('Q')
    const ap = ctx.register(
      ctx.flateStream(appearance.join('\n'), {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: highlight ? rect : [0, 0, 18, 18],
        Resources: highlight ? { ExtGState: { Opacity: transparency } } : {},
      }),
    )
    const annotation = ctx.obj({
      Type: 'Annot',
      Subtype: highlight ? 'Highlight' : 'Text',
      P: page.ref,
      Rect: rect,
      ...(highlight ? { QuadPoints: quads } : { Name: 'Comment', Open: false }),
      Contents: PDFHexString.fromText(text),
      C: colour,
      T: PDFHexString.fromText(mark.author || 'PaperPane'),
      NM: PDFHexString.fromText(mark.id),
      AP: { N: ap },
      F: 4,
    })
    page.node.addAnnot(ctx.register(annotation))
  }
  return doc.save({ updateFieldAppearances: false })
}
