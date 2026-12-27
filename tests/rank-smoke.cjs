const { rank } = require('../desktop/rank.cjs')
rank({
  mode: 'evidence',
  query: 'Which pigment gives leaves their green colour?',
  passages: [
    'The moon orbits Earth.',
    'Chlorophyll produces the green colour in most leaves.',
    'A paper can contain appendices.',
  ],
})
  .then((result) => {
    console.log('Synthetic test indices', result)
    if (result[0] !== 1) process.exitCode = 1
  })
  .catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
