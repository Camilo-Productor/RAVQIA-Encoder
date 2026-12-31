const { app, BrowserWindow, ipcMain, Menu, safeStorage, shell } = require('electron');
const path = require('node:path'), fs = require('node:fs'), net = require('node:net'), http = require('node:http');
const capture = require('./capture');
const mixer = require('./mixer');
const toSocket = d => { if (live && sock.writableLength < 262144) sock.write(d); };
let win, sock, cfg, live = false, want = false, retry;
const file = () => path.join(app.getPath('userData'), 'servidor.json');
// Estado real de la transmisión, para avisarle a Studio.
let estadoStudio = 'desconectado', studioUrl = '', studioVisto = 0;
const state = (s, m) => {
  if (s === 'live') estadoStudio = 'transmitiendo';
  else if (/^(Error|Rechazado|Conexión cerrada)/.test(m || '')) estadoStudio = 'error';
  else if (s === 'wait') estadoStudio = 'conectando';
  else if (s === 'off' && estadoStudio !== 'error') estadoStudio = 'desconectado';
  else if (s === 'off' && m === 'Desconectado') estadoStudio = 'desconectado';
  if (win && !win.isDestroyed()) win.webContents.send('state', s, m);
};
const auth = () => 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64');
const clean = s => String(s || '').replace(/[\r\n]/g, ' ').trim();

function open() {
  let head = '';
  const s = sock = net.connect(+cfg.port, cfg.host);
  state('wait', `Conectando a ${cfg.host}:${cfg.port}${cfg.mount}`);
  s.setTimeout(10000, () => s.destroy(new Error('el servidor no responde')));
  s.on('connect', () => s.write([`SOURCE ${cfg.mount} HTTP/1.0`, `Authorization: ${auth()}`,
    'User-Agent: RAVQIA-Encoder/0.1', 'Content-Type: audio/mpeg', `ice-name: ${cfg.name}`,
    'ice-public: 0', `ice-audio-info: bitrate=${cfg.bitrate}`, '', ''].join('\r\n')));
  s.on('data', d => {
    if (live) return;
    head += d;
    if (!head.includes('\n')) return;
    if (/^HTTP\/1\.\d 200|^OK/.test(head)) { live = true; s.setTimeout(0); state('live', 'Al aire');
      mixer.open('live', cfg.bitrate, toSocket).then(() => { if (!live) mixer.close('live'); }, e => state(null, 'Codificador: ' + e.message)); }
    else { want = false; s.destroy(); state('off', 'Rechazado: ' + head.split('\n')[0].trim()); }
  });
  s.on('error', e => state('wait', 'Error: ' + e.message));
  s.on('close', () => {
    if (s !== sock) return;
    live = false; mixer.close('live');
    if (want) { state('wait', 'Conexión cerrada. Reintento en 5 s'); retry = setTimeout(open, 5000); }
    else state('off');
  });
}
function stop() { want = false; live = false; mixer.close('live'); clearTimeout(retry); sock?.destroy(); }

// Lista de emisoras; cada contraseña se guarda cifrada. Migra los datos de versiones anteriores.
const unlock = ({ secret, ...c }) => { try { if (secret) c.pass = safeStorage.decryptString(Buffer.from(secret, 'base64')); } catch { c.pass = ''; } return c; };
const lock = ({ pass, ...c }) => safeStorage.isEncryptionAvailable() ? { ...c, secret: safeStorage.encryptString(pass || '').toString('base64') } : { ...c, pass };
ipcMain.handle('load', () => {
  try {
    const d = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!d.stations) return { stations: d.host ? [unlock(d)] : [], sel: -1 };
    return { stations: d.stations.map(unlock), sel: d.sel };
  } catch { return { stations: [], sel: -1 }; }
});
ipcMain.handle('save', (_e, d) => fs.writeFileSync(file(), JSON.stringify({ stations: d.stations.map(lock), sel: d.sel })));
ipcMain.handle('connect', (_e, c) => {
  stop();
  cfg = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, clean(v)]));
  cfg.host = cfg.host.replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
  cfg.mount = '/' + cfg.mount.replace(/^\/+/, '');
  if (!cfg.host || !(+cfg.port > 0 && +cfg.port < 65536)) return state('off', 'Revisa el servidor y el puerto');
  want = true; open();
});
ipcMain.handle('stop', () => { stop(); state('off', 'Desconectado'); });
ipcMain.on('meta', (_e, title) => {
  if (!live) return;
  const q = new URLSearchParams({ mode: 'updinfo', mount: cfg.mount, song: title, charset: 'UTF-8' });
  http.get({ host: cfg.host, port: cfg.port, path: '/admin/metadata?' + q, headers: { Authorization: auth() }, timeout: 5000 },
    r => { r.resume(); state(null, r.statusCode === 200 ? 'Título enviado: ' + title : `El servidor no aceptó el título (${r.statusCode})`); })
    .on('timeout', function () { this.destroy(); }).on('error', e => state(null, 'Título no enviado: ' + e.message));
});
// Studio solo responde sin cabecera Origin, por eso se consulta desde aquí.
ipcMain.handle('studio', (_e, url) => new Promise((ok, no) => {
  if (!/^http:\/\/127\.0\.0\.1:8765\/estado\?clave=[0-9a-f]+$/i.test(url)) return no(new Error('dirección no válida'));
  studioUrl = url; studioVisto = Date.now();
  const req = http.get(url, { timeout: 2000 }, r => {
    let t = ''; r.on('data', d => t += d);
    r.on('end', () => { try { if (r.statusCode !== 200) throw new Error('clave rechazada'); ok(JSON.parse(t)); } catch (e) { no(e); } });
  });
  req.on('timeout', () => req.destroy(new Error('sin respuesta'))).on('error', no);
}));

// Grabación: MP3 en Documentos, escrito a medida que llega.
let rec = null;
const recDir = () => { const d = path.join(app.getPath('documents'), 'RAVQIA Encoder', 'Grabaciones'); fs.mkdirSync(d, { recursive: true }); return d; };
const endRec = () => {
  try { mixer.close('rec', true); } finally { if (rec !== null) fs.closeSync(rec); rec = null; }
};
ipcMain.handle('rec', async (_e, on, bitrate) => {
  endRec();
  if (!on) return '';
  const p = path.join(recDir(), 'ravqia-' + new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-') + 'Z.mp3');
  rec = fs.openSync(p, 'wx');
  await mixer.open('rec', bitrate, d => { try { fs.writeSync(rec, d); } catch (e) { mixer.close('rec'); state(null, 'La grabación se detuvo: ' + e.message); } });
  return p;
});
ipcMain.handle('folder', () => shell.openPath(recDir()));
ipcMain.on('size', () => {});

ipcMain.handle('devices', () => capture.devices());
const toWin = (...a) => win && !win.isDestroyed() && win.webContents.send(...a);
ipcMain.on('cap-start', (_e, id, dev) => {
  mixer.setActive(id, true);
  capture.start(id, String(dev), d => mixer.push(id, d), msg => { mixer.setActive(id, false); toWin('cap-error', id, msg); });
});
ipcMain.on('cap-stop', (_e, id) => { capture.stop(id); mixer.setActive(id, false); });
ipcMain.on('gain', (_e, id, v) => { mixer.gain[id] = Number(v) || 0; });
mixer.levels(p => { if (win && !win.isDestroyed()) win.webContents.send('level', p); });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 480, height: 700, useContentSize: true, resizable: false, maximizable: false,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b0614', symbolColor: '#ffffff', height: 32 }, title: 'RAVQIA Encoder', backgroundColor: '#000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false } });
  win.loadFile('index.html');
});
app.on('window-all-closed', () => { stop(); endRec(); capture.stopAll(); app.quit(); });

// Aviso a Studio cada 2 s, solo mientras el vínculo esté activo. Si Studio no responde, se ignora.
setInterval(() => {
  if (!studioUrl || Date.now() - studioVisto > 6000) return;
  const body = JSON.stringify({ estado: estadoStudio });
  const req = http.request(studioUrl.replace('/estado?', '/encoder?'), { method: 'POST', timeout: 1500,
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, r => r.resume());
  req.on('timeout', () => req.destroy()).on('error', () => {});
  req.end(body);
}, 2000);
