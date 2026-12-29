'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('circlePicker', {
  save(payload) { ipcRenderer.send('circle:save', payload || {}); },
  cancel() { ipcRenderer.send('circle:cancel'); },
});
