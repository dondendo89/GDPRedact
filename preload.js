const { contextBridge, ipcRenderer } = require('electron');
const call = async (ch, ...a) => {
  const r = await ipcRenderer.invoke(ch, ...a);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
contextBridge.exposeInMainWorld('api', {
  balance: () => call('credits:balance'),
  ner: (text) => call('ai:ner', text),
  onProgress: (cb) => ipcRenderer.on('ai:progress', (_e, p) => cb(p)),
  checkout: (packs) => call('credits:checkout', packs),
  openFiles: () => call('file:open'),
  exportPdf: (payload) => call('pdf:export', payload),
  reveal: (p) => call('share:reveal', p),
  mail: (p) => call('share:mail', p),
  saveAs: (p) => call('share:saveas', p),
});
