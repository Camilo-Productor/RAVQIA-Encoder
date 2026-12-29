const { contextBridge: b, ipcRenderer: r } = require('electron');
b.exposeInMainWorld('api', {
  load: () => r.invoke('load'), save: c => r.invoke('save', c),
  connect: c => r.invoke('connect', c), stop: () => r.invoke('stop'),
  audio: d => r.send('audio', d), meta: t => r.send('meta', t),
  studio: u => r.invoke('studio', u),
  onState: f => r.on('state', (_e, s, m) => f(s, m))
});
