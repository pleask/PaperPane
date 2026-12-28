const { contextBridge, ipcRenderer, webUtils } = require('electron')
const call =
  (channel) =>
  (...args) =>
    ipcRenderer.invoke(channel, ...args)
const subscribe = (channel) => (fn) => {
  const cb = (_event, data) => fn(data)
  ipcRenderer.on(channel, cb)
  return () => ipcRenderer.removeListener(channel, cb)
}
contextBridge.exposeInMainWorld('paperPane', {
  mac: process.platform === 'darwin',
  account: process.argv.includes('--paperpane-account')
    ? {
        state: call('account-state'),
        onChange: subscribe('account-state'),
        login: call('account-login'),
        cancel: call('account-cancel'),
        logout: call('account-logout'),
      }
    : undefined,
  initial: call('initial'),
  folderNotes: call('folder-notes'),
  saveFolderNote: call('save-folder-note'),
  exportNotes: call('export-notes'),
  exportAnnotations: call('export-annotations'),
  open: call('open'),
  recent: call('recent'),
  read: call('read'),
  publication: call('publication'),
  lookupTitle: call('paper-title'),
  onLookupProgress: subscribe('lookup-progress'),
  findPaper: call('find-paper'),
  searchConcept: call('search-concept'),
  searchAuthor: call('search-author'),
  cancelLookup: call('cancel-lookup'),
  watch: call('watch'),
  clear: call('clear'),
  dropped: (file) => ipcRenderer.invoke('drop', webUtils.getPathForFile(file)),
  onOpen: subscribe('open-document'),
  changed: subscribe('changed'),
  command: subscribe('command'),
  external: call('external'),
  planResearch: call('plan-research'),
  answerResearch: call('answer-research'),
  prepareReader: call('prepare-reader'),
  cancelResearch: call('cancel-research'),
  onExplanationText: subscribe('explanation-text'),
})
