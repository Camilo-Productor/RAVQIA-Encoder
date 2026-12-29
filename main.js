const { app, BrowserWindow, ipcMain, Menu, safeStorage } = require('electron');
const path = require('node:path'), fs = require('node:fs'), net = require('node:net'), http = require('node:http');
let win, sock, cfg, live = false, want = false, retry;
const file = () => path.join(app.getPath('userData'), 'servidor.json');
const state = (s, m) => win && !win.isDestroyed() && win.webContents.send('state', s, m);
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
    if (/^HTTP\/1\.\d 200|^OK/.test(head)) { live = true; s.setTimeout(0); state('live', 'Al aire'); }
    else { want = false; s.destroy(); state('off', 'Rechazado: ' + head.split('\n')[0].trim()); }
  });
  s.on('error', e => state('wait', 'Error: ' + e.message));
  s.on('close', () => {
    if (s !== sock) return;
    live = false;
    if (want) { state('wait', 'Conexión cerrada. Reintento en 5 s'); retry = setTimeout(open, 5000); }
    else state('off');
  });
}
function stop() { want = false; live = false; clearTimeout(retry); sock?.destroy(); }

ipcMain.handle('load', () => {
  try {
    const c = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (c.secret) c.pass = safeStorage.decryptString(Buffer.from(c.secret, 'base64'));
    delete c.secret; return c;
  } catch { return {}; }
});
ipcMain.handle('save', (_e, c) => {
  const o = { ...c };
  if (safeStorage.isEncryptionAvailable()) { o.secret = safeStorage.encryptString(o.pass || '').toString('base64'); delete o.pass; }
  fs.writeFileSync(file(), JSON.stringify(o));
});
ipcMain.handle('connect', (_e, c) => {
  stop();
  cfg = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, clean(v)]));
  cfg.host = cfg.host.replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
  cfg.mount = '/' + cfg.mount.replace(/^\/+/, '');
  if (!cfg.host || !(+cfg.port > 0 && +cfg.port < 65536)) return state('off', 'Revisa el servidor y el puerto');
  want = true; open();
});
ipcMain.handle('stop', () => { stop(); state('off', 'Desconectado'); });
ipcMain.on('audio', (_e, d) => { if (live && sock.writableLength < 262144) sock.write(Buffer.from(d)); });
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
  const req = http.get(url, { timeout: 2000 }, r => {
    let t = ''; r.on('data', d => t += d);
    r.on('end', () => { try { if (r.statusCode !== 200) throw new Error('clave rechazada'); ok(JSON.parse(t)); } catch (e) { no(e); } });
  });
  req.on('timeout', () => req.destroy(new Error('sin respuesta'))).on('error', no);
}));

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 1080, height: 800, minWidth: 820, minHeight: 640, title: 'RAVQIA Encoder', backgroundColor: '#000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false } });
  win.loadFile('index.html');
});
app.on('window-all-closed', () => { stop(); app.quit(); });
