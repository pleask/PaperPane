import assert from 'node:assert/strict'
import test from 'node:test'
import { confirmsTitle } from '../src/identity.ts'

const line = (text, y = 0.1, h = 0.022, x = 0.12) => ({ text, x, y, w: 0.65, h })
const title = 'Efficient Interventions in Multi-Agent Systems'
const filename = 'arXiv-2410.12345'

test('uses the visible title despite a filename, out-of-order rows and line numbers', () => {
  const rows = [
    line('000', 0.1, 0.013, 0.04),
    line('Proceedings of the annual meeting', 0.04, 0.012),
    line('in Multi–Agent Systems*', 0.128),
    line('Eﬃcient Interventions', 0.1),
    line('A. Author', 0.18, 0.013),
    line('Abstract', 0.24, 0.015),
  ]
  assert.equal(confirmsTitle(title, filename, rows), true)
  assert.equal(rows[0].text, '000')
})

test('handles discretionary hyphens, soft hyphens and hard hyphens at line breaks', () => {
  for (const lines of [
    ['Efficient inter‐', 'ventions in multi-agent systems'],
    ['Efficient inter\u00adventions in multi-', 'agent systems'],
    ['Efficient inter-', 'ventions in multi-', 'agent systems'],
  ]) {
    assert.equal(
      confirmsTitle(
        title,
        filename,
        lines.map((s, i) => line(s, 0.1 + i * 0.027)),
      ),
      true,
    )
  }
})

test('recognises PDF small caps without stripping normal word boundaries', () => {
  const rows = [
    line('Published as a conference paper at ICLR 2023', 0.034, 0.0127),
    line('R ELATIVE REPRESENTATIONS ENABLE', 0.0998),
    line('ZERO - SHOT LATENT SPACE COMMUNICATION', 0.1285),
    line('Luca Moschella', 0.1638, 0.0127),
    line('ABSTRACT', 0.253, 0.0152),
  ]
  const expected = 'Relative representations enable zero-shot latent space communication'
  assert.equal(confirmsTitle(expected, filename, rows), true)
  assert.equal(confirmsTitle(expected.replace('latent space', 'latentspace'), filename, rows), false)
  assert.equal(confirmsTitle(expected.replace('zero-shot', 'one-shot'), filename, rows), false)
  assert.equal(
    confirmsTitle('Steering evaluation-aware language models to act like they are deployed', filename, [
      line('S TEERING E VALUATION -AWARE L ANGUAGE M ODELS', 0.1001),
      line('TO ACT L IKE T HEY A RE D EPLOYED', 0.1288),
    ]),
    true,
  )
  assert.equal(confirmsTitle('A study of models', filename, [line('A S TUDY OF M ODELS')]), true)
})

test('requires the whole title, preserving word order, numbers and subtitles', () => {
  for (const rows of [
    [line('Interventions in Efficient Multi-Agent Systems')],
    [line('Inefficient Interventions in Multi-Agent Systems')],
    [line(title), line('2', 0.127)],
    [line(title), line('A Replication Study', 0.127)],
    [line('A Critical Review of'), line(title, 0.127)],
  ]) {
    assert.equal(confirmsTitle(title, filename, rows), false)
  }
})

test('ignores title mentions in running heads, abstracts, prose and footnotes', () => {
  for (const rows of [
    [line(title, 0.04, 0.012), line('A Different Paper')],
    [line('Abstract', 0.15), line(title, 0.19)],
    [line('Abstract—We compare the findings of', 0.14), line(title, 0.17)],
    [line('This paper extends ' + title)],
    [line(title, 0.88, 0.01)],
  ]) {
    assert.equal(confirmsTitle(title, filename, rows), false)
  }
})

test('metadata can fill an absent heading but cannot override conflicting visible evidence', () => {
  assert.equal(confirmsTitle(title, title.toUpperCase(), []), true)
  assert.equal(confirmsTitle(title, filename, []), false)
  assert.equal(confirmsTitle(title, title, [line('A Different Paper')]), false)
  assert.equal(confirmsTitle('', '', []), false)
  assert.equal(confirmsTitle('—', '—', []), false)
})

test('a mixed-case acronym can be spaced by small caps, without weakening other word boundaries', () => {
  const rows = [
    line('V ISUAL BERT: A S IMPLE AND P ERFORMANT'),
    line('BASELINE FOR V ISION AND L ANGUAGE', 0.127),
  ]
  assert.equal(
    confirmsTitle(
      'VisualBERT: A Simple and Performant Baseline for Vision and Language',
      filename,
      rows,
    ),
    true,
  )
  assert.equal(
    confirmsTitle('VisualBERT: A Simple and Performant Baseline for Vision', filename, rows),
    false,
  )
  assert.equal(confirmsTitle('Another title', filename, [line('AN OTHER TITLE')]), false)
})

test('a compact proceedings heading ends before a separate byline with affiliation numbers', () => {
  const rows = [
    line(title, 0.072, 0.017),
    line('Alice Doe', 0.099, 0.014),
    line('1', 0.098, 0.01, 0.29),
    line(', Bob Smith', 0.099, 0.014, 0.31),
  ]
  assert.equal(confirmsTitle(title, filename, rows), true)
  assert.equal(
    confirmsTitle(title, filename, [rows[0], line('An independent replication', 0.099, 0.014)]),
    false,
  )
})

test('a plural acronym in small caps can separate the final s without losing a word or subtitle', () => {
  const heading = [line('G AUSSIAN E RROR L INEAR U NITS (GELU S )')]
  const expected = 'Gaussian Error Linear Units (GELUs)'
  assert.equal(confirmsTitle(expected, filename, heading), true)
  assert.equal(confirmsTitle(expected, filename, [line('Gaussian Error Linear Units (GELUs)')]), true)
  assert.equal(confirmsTitle('Gaussian Error Linear Units (GELU)', filename, heading), false)
  assert.equal(confirmsTitle('Gaussian Error Linear Units (GE LUs)', filename, heading), false)
  assert.equal(confirmsTitle(expected, filename, [...heading, line('A Replication', 0.126)]), false)
})
