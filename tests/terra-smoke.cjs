// Manual, opt-in integration check. Uses one signed-in Codex web lookup.
const assert = require('node:assert/strict')
const { findPaper } = require('../desktop/find-paper.cjs')
const title = 'Understanding image representations by measuring their equivariance and equivalence'
const start = Date.now()
findPaper({ title, author: 'Karel Lenc', year: '2015' }, new AbortController().signal)
  .then((result) => {
    console.log('Terra found', result.url, 'in', Date.now() - start, 'ms')
    assert.equal(result.title, title)
    assert.match(
      result.url,
      /^https:\/\/(?:arxiv\.org\/pdf\/1411\.5908(?:v\d+)?|openaccess\.thecvf\.com\/content_cvpr_2015\/papers\/Lenc_Understanding_Image_Representations_2015_CVPR_paper\.pdf)$/i,
    )
  })
  .catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
