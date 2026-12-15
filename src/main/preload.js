const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('vatApi', {
  getConfig: () => ipcRenderer.invoke('vat:get-config'),
  updateConfig: (patch) => ipcRenderer.invoke('vat:update-config', patch),
  resetPosition: () => ipcRenderer.invoke('vat:reset-position'),
  getState: () => ipcRenderer.invoke('vat:get-state'),
  startListening: () => ipcRenderer.invoke('vat:start-listening'),
  stopListening: () => ipcRenderer.invoke('vat:stop-listening'),
  toggleListening: () => ipcRenderer.invoke('vat:toggle-listening'),
  showNativeWindow: () => ipcRenderer.invoke('vat:native-show'),
  hideNativeWindow: () => ipcRenderer.invoke('vat:native-hide'),
  setLocked: (locked) => ipcRenderer.invoke('vat:set-locked', Boolean(locked)),
  setVisible: (visible) => ipcRenderer.invoke('vat:set-visible', Boolean(visible)),
  openSettings: () => ipcRenderer.invoke('vat:open-settings'),
  setDemoPreview: (enabled) => ipcRenderer.invoke('vat:set-demo-preview', Boolean(enabled)),
  testTranslation: (sampleText) => ipcRenderer.invoke('vat:test-translation', sampleText),
  getCacheStats: () => ipcRenderer.invoke('vat:get-cache-stats'),
  clearCache: () => ipcRenderer.invoke('vat:clear-cache'),
  clearCaptions: () => ipcRenderer.invoke('vat:clear-captions'),
  onCaption: (cb) => subscribe('vat:caption', cb),
  onCaptionsState: (cb) => subscribe('vat:captions-state', cb),
  onCaptionLineUpdate: (cb) => subscribe('vat:caption-line-update', cb),
  onStatus: (cb) => subscribe('vat:status', cb),
  onConfig: (cb) => subscribe('vat:config', cb),
  onToast: (cb) => subscribe('vat:toast', cb),
  onDemoPreview: (cb) => subscribe('vat:demo-preview', cb)
});
