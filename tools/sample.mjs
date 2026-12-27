import { PDFDocument, PDFName, StandardFonts as F, rgb } from 'pdf-lib'
import { writeFile } from 'node:fs/promises'

// A small, self-contained paper for trying the reader without opening a private file.
const doc = await PDFDocument.create()
doc.setTitle('Reading a paper out of order')
doc.setAuthor('PaperPane')
doc.setCreationDate(new Date('2026-01-01T00:00:00Z'))
doc.setModificationDate(new Date('2026-01-01T00:00:00Z'))
const [serif, italic, sans, bold, symbol] = await Promise.all(
  [F.TimesRoman, F.TimesRomanItalic, F.Helvetica, F.HelveticaBold, F.Symbol].map((x) =>
    doc.embedFont(x),
  ),
)
const [ink, muted, plum, light, copper, line, paper] = [
  '342A36',
  '645867',
  '504257',
  'EAE5E7',
  '986239',
  'C4BBC1',
  'FFFFFF',
].map((v) => rgb(...v.match(/../g).map((x) => parseInt(x, 16) / 255)))
const pages = Array.from({ length: 4 }, () => doc.addPage([612, 792]))
const dests = {
  'section.1': [0, 518],
  'equation.1': [0, 276],
  'figure.1': [1, 631],
  'section.2': [1, 323],
  'table.1': [2, 619],
  'section.3': [2, 417],
  'appendix.A': [3, 689],
  'subsection.A.1': [3, 438],
  'subsection.A.2': [3, 277],
  'cite.vaswani2017attention': [3, 124],
}
const arr = Object.keys(dests)
  .sort()
  .flatMap((key) => {
    let [n, y] = dests[key]
    return [PDFName.of(key), [pages[n].ref, PDFName.of('XYZ'), 60, y, null]]
  })
// The old-style /Dests dictionary is interoperable with native viewers.
const dict = doc.context.obj({})
for (let i = 0; i < arr.length; i += 2) dict.set(arr[i], doc.context.obj(arr[i + 1]))
doc.catalog.set(PDFName.of('Dests'), dict)
let page
const draw = (t, x, y, size = 13, font = serif, color = ink) =>
  page.drawText(t, { x, y, font, size, color })
const rule = (y, x = 60, end = 552, color = line, thickness = 0.8) =>
  page.drawLine({ start: { x, y }, end: { x: end, y }, color, thickness })
const block = (x, y, width, height, color) => page.drawRectangle({ x, y, width, height, color })
function link(t, key, x, y, font = serif, size = 13.5) {
  const w = font.widthOfTextAtSize(t, size)
  draw(t, x, y, size, font, plum)
  rule(y - 1.5, x, x + w, plum, 0.55)
  const obj = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [x, y - 3, x + w, y + size],
    Border: [0, 0, 0],
    Dest: PDFName.of(key),
  })
  page.node.addAnnot(doc.context.register(obj))
  return w
}
function para(y, text, sz = 13.5, x = 60, width = 490, font = serif, leading = 20) {
  let cx = x
  for (const part of text.match(/\{[^}]+\}|\S+/g)) {
    const tok = part.startsWith('{') ? part.slice(1, -1).split('|') : [part]
    const w = font.widthOfTextAtSize(tok[0], sz)
    if (cx + w > x + width) {
      cx = x
      y -= leading
    }
    if (tok[1]) link(tok[0], tok[1], cx, y, font, sz)
    else draw(tok[0], cx, y, sz, font)
    cx += w + font.widthOfTextAtSize(' ', sz)
  }
  return y
}
function base(n, title) {
  page = pages[n - 1]
  block(0, 0, 612, 792, paper)
  draw('PAPERPANE     /     FIELD NOTES', 60, 748, 9, bold, plum)
  draw('A GUIDE TO THE READER', 434, 748, 8, sans, muted)
  rule(735)
  draw('Reading a paper out of order', 60, 38, 10, italic, muted)
  draw('0' + n + '    /    04', 510, 38, 8, bold, muted)
  rule(57)
  draw(title, 60, 665, n === 1 ? 35 : 30, serif, plum)
}
base(1, 'Reading a paper out of order')
draw('An interactive guide to checking a claim without losing your place', 60, 631, 16, italic, muted)
block(60, 554, 492, 48, light)
draw('Try it', 76, 573, 11, bold, plum)
para(
  573,
  'Click {Figure 1|figure.1} and then {Table 1|table.1} to see both beside this page.',
  13,
  124,
  410,
)
draw('1     Half as many mistakes?', 60, 495, 21, serif)
para(
  460,
  'A paper claims that a new method halves the error rate. You want to compare the figure with that claim, but the chart shows accuracy rising from 80% to 90%. Can both be right?',
)
para(
  400,
  'Alongside starts empty. Each link adds a new item at the top, so the table now sits above the chart. Both show just the image and its caption. Click either image to enlarge it.',
)
para(
  333,
  'The old method gets 40 of 200 questions wrong. The new one gets 20 wrong. Click {Equation (1)|equation.1} to see the calculation on its own.',
)
const formula = [
  ['Relative reduction in errors', italic],
  ['   =   (40 ', serif],
  ['−', symbol],
  [' 20) / 40   =   50%', serif],
]
let cursor = (612 - formula.reduce((w, [t, f]) => w + f.widthOfTextAtSize(t, 16), 0)) / 2
for (const [text, font] of formula) {
  draw(text, cursor, 256, 16, font)
  cursor += font.widthOfTextAtSize(text, 16)
}
draw('(1)', 534, 256, 14)
para(
  207,
  'Click {Appendix A|appendix.A} to see what counts as an error. A section or appendix opens with all its subsections and stops at the next heading of the same or a higher level.',
)
para(
  145,
  'This example uses invented data. Click {Vaswani et al. (2017)|cite.vaswani2017attention} to open a real paper from arXiv. If a reference has no link, PaperPane can look up the published title without a sign-in. You can also attach your own PDF.',
  12.5,
  60,
  486,
  italic,
  17,
)

base(2, 'A closer look at accuracy')
block(60, 423, 492, 203, light)
draw('QUESTIONS ANSWERED CORRECTLY', 83, 595, 9, bold, plum)
const start = 194
const span = 328
for (const [i, [label, pct, color]] of [
  ['Old method', 80, copper],
  ['New method', 90, plum],
].entries()) {
  const y = 533 - i * 55
  const width = (span * pct) / 100
  draw(label, 83, y + 10, 14)
  block(start, y, span, 30, paper)
  block(start, y, width, 30, color)
  draw(pct + '%', start + width - 39, y + 10, 12, bold, color === copper ? rgb(1, 1, 1) : paper)
}
rule(463, start, start + span, muted)
for (let i = 0; i <= 4; i++) {
  const x = start + (span * i) / 4
  const label = i * 25 + '%'
  block(x - 0.4, 459, 0.8, 4, muted)
  draw(label, x - sans.widthOfTextAtSize(label, 10) / 2, 442, 10, sans, muted)
}
draw('Figure 1.   Accuracy on the same 200 questions.', 60, 397, 14, italic)
draw(
  'The new method answers 90% correctly, a gain of 10 percentage points over the old method.',
  60,
  375,
  12.5,
)
draw('2     Keeping a sentence beside the chart', 60, 302, 21, serif)
para(
  266,
  'Select the last sentence of the caption and click “Add to sidebar” to keep the exact words. Once you sign in, PaperPane can explain highlighted text automatically. Pin the explanation beside {Table 1|table.1} while you check the arithmetic.',
)
para(
  187,
  'To keep the original layout, drag down either margin from the top of the chart to the end of the caption. Release to add that exact strip of the PDF to the sidebar.',
)
para(
  120,
  'Click an item’s heading to collapse or expand it. Closing the chart leaves the table in place. To try this with your own paper, press Command–O.',
)

base(3, 'Choosing a view')
draw('Table 1.   Correct answers and errors on the same set of questions.', 60, 601, 15, italic)
block(60, 544, 492, 36, plum)
const columns = [76, 261, 340, 429, 534]
for (const [row, cells] of [
  ['Method', 'Correct', 'Errors', 'Total', 'Accuracy'],
  ['Old method', '160', '40', '200', '80%'],
  ['New method', '180', '20', '200', '90%'],
].entries()) {
  const y = 558 - row * 38
  const font = row === 0 ? bold : serif
  const size = row === 0 ? 11 : 14
  for (const [i, text] of cells.entries()) {
    const x = columns[i] - (i === 0 ? 0 : font.widthOfTextAtSize(text, size))
    draw(text, x, y, size, font, row === 0 ? paper : ink)
  }
  if (row) rule(y - 13)
}
draw('3     Asking about the numbers', 60, 394, 21, serif)
para(
  356,
  'Sign in with ChatGPT at the bottom of the sidebar and ask “How many mistakes did the new method make?” Then try “What would its accuracy be if it made twice as many?”',
)
para(
  277,
  'Terra uses your ChatGPT plan to read your question, previous answers and relevant text or images from this paper and the sidebar. You can refer to a folded item too. Close it to leave it out of future questions.',
)
para(
  185,
  'Leave “Follow citations” on to search additional papers. Expand the excerpts to check the answer. For this example, compare the calculation in {Section 1|section.1} with the rule for counting errors in {Appendix A|appendix.A} on the next page.',
)

base(4, 'A     Counting errors')
para(
  615,
  'Each method gets the same 200 questions. Every question has one correct answer, and each method gives one answer per question. A wrong answer counts as one error.',
)
para(
  534,
  'The old method gets 160 right, leaving 40 errors. The new one gets 180 right, leaving 20. That puts the error rates at 20% and 10%. The difference is 10 percentage points, or half the original error rate.',
)
draw('A.1     What if a question goes unanswered?', 60, 415, 20, serif)
para(
  378,
  'Suppose the new method gives 180 correct answers, 10 wrong answers and 10 blanks. If each skipped question counts as an error, the accuracy is still 90%. If we count only the 190 questions it answers, the same 180 correct answers give an accuracy of about 95%.',
)
draw('A.2     Checking the original claim', 60, 254, 20, serif)
para(
  218,
  'Look back at {Table 1|table.1} and compare the totals. Both methods answered all 200 questions, so {Equation (1)|equation.1} gives the same relative reduction whether you use error counts or error rates.',
)
draw('Reference', 60, 138, 11, bold, plum)
para(
  111,
  'Vaswani, A. et al. Attention Is All You Need. Advances in Neural Information Processing Systems, 2017. arXiv:1706.03762.',
  12,
)
await writeFile('public/guide.pdf', await doc.save({ useObjectStreams: false }))
