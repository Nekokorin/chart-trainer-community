const { contextBridge, ipcRenderer } = require('electron')
const invoke = channel => (...args) => ipcRenderer.invoke(channel, ...args)

contextBridge.exposeInMainWorld('trainerNative', {
  platform: process.platform,
  contractCandles: invoke('contract-candles'),
  trainingHistory: invoke('training-history'),
  fetchJson: invoke('fetch-json'),
  postJson: invoke('post-json'),
  storeGet: invoke('store-get'),
  storeSet: invoke('store-set'),
  notesList: invoke('notes-list'),
  notesSave: invoke('notes-save'),
  notesDelete: invoke('notes-delete'),
  noteHistory: invoke('notes-history'),
  noteRestore: invoke('notes-restore'),
  notesImageSave: invoke('notes-image-save'),
  notesImageRead: invoke('notes-image-read'),
  quantCacheRead: invoke('quant-cache-read'),
  quantCacheWrite: invoke('quant-cache-write'),
})
