'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('areaBridge', {
  save(payload) { ipcRenderer.send('area:save', payload || {}); },
  moveTo(payload) { ipcRenderer.send('area:move-save', payload || {}); },
  remove() { ipcRenderer.send('area:remove'); },
  cancel() { ipcRenderer.send('area:cancel'); },
  onError(callback) {
    ipcRenderer.on('area:error', (_event, message) => { try { callback(String(message || '')); } catch { /* ignore */ } });
  },
  onInit(callback) {
    ipcRenderer.on('area:init', (_event, payload) => { try { callback(payload || {}); } catch { /* ignore */ } });
  },
  onRing(callback) {
    ipcRenderer.on('area:ring', (_event, payload) => { try { callback(payload || {}); } catch { /* ignore */ } });
  },
});
