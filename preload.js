const { contextBridge: b, ipcRenderer: r } = require('electron');
b.exposeInMainWorld('api', {
  load: () => r.invoke('load'), save: c => r.invoke('save', c),
  connect: c => r.invoke('connect', c), stop: () => r.invoke('stop'),
  meta: t => r.send('meta', t),
  studio: u => r.invoke('studio', u),
  size: big => r.send('size', big), rec: (on, q) => r.invoke('rec', on, q), gain: (i, v) => r.send('gain', i, v),
  onLevel: f => r.on('level', (_e, p) => f(p)),
  folder: () => r.invoke('folder'),
  devices: () => r.invoke('devices'), capStart: (id, dev) => r.send('cap-start', id, dev), capStop: id => r.send('cap-stop', id),
  onCapture: (id, data, error) => {
    r.on('cap-data', (_e, i, d) => { if (i === id) data(d); });
    r.on('cap-error', (_e, i, m) => { if (i === id) error(m); });
  },
  onState: f => r.on('state', (_e, s, m) => f(s, m))
});
