const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('llEngine', {
  env: () => ipcRenderer.invoke('env'),
  devices: () => ipcRenderer.invoke('eng:devices'),
  cmd: (o) => ipcRenderer.invoke('eng:cmd', o),
  state: () => ipcRenderer.invoke('eng:state'),
  pickFiles: () => ipcRenderer.invoke('eng:pickFiles'),
  openMixer: () => ipcRenderer.invoke('eng:openMixer'),
  onTick: (fn) => ipcRenderer.on('eng:tick', (_e, t) => fn(t)),
  onState: (fn) => ipcRenderer.on('eng:state', (_e, s) => fn(s)),
  onLog: (fn) => ipcRenderer.on('eng:log', (_e, l) => fn(l)),
});
