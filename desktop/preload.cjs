'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petDesktop', {
  onState(callback) {
    ipcRenderer.on('pet:state', (_event, state) => {
      try { callback(state); } catch { /* ignore renderer callback errors */ }
    });
  },
  onPlayAction(callback) {
    ipcRenderer.on('pet:play-action', (_event, file) => {
      try { callback(file); } catch { /* ignore renderer callback errors */ }
    });
  },
  onNotice(callback) {
    ipcRenderer.on('pet:notice', (_event, text) => {
      try { callback(String(text || '')); } catch { /* ignore renderer callback errors */ }
    });
  },
  onForcedAction(callback) {
    ipcRenderer.on('pet:forced-action', (_event, payload) => {
      try { callback(payload || {}); } catch { /* ignore renderer callback errors */ }
    });
  },
  onWalk(callback) {
    ipcRenderer.on('pet:walk', (_event, payload) => {
      try { callback(payload || {}); } catch { /* ignore renderer callback errors */ }
    });
  },
  openActionMenu() { ipcRenderer.send('pet:menu'); },
  logAction(file) { ipcRenderer.send('pet:action-log', String(file || '')); },
  dragStart(payload) { ipcRenderer.send('pet:drag-start', payload); },
  dragMove(payload) { ipcRenderer.send('pet:drag-move', payload); },
  dragEnd() { ipcRenderer.send('pet:drag-end'); },
  setHits(rects) { ipcRenderer.send('pet:set-hits', rects); },
});
