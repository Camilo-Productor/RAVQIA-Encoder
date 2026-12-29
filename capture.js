// Lee las entradas de audio de Windows con FFmpeg (DirectShow), fuera del navegador.
const { spawn, execFile } = require('node:child_process');
const FFMPEG = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
const procs = new Map();

function parse(text) {
  const list = [];
  let last = null;
  for (const line of text.split(/\r?\n/)) {
    const alt = line.match(/Alternative name "(.+)"/);
    if (alt) { if (last) last.deviceId = alt[1]; last = null; continue; }
    const m = line.match(/\]\s+"(.+)"\s+\((audio|video|none)\)/);
    if (!m) continue;
    last = m[2] === 'audio' ? { deviceId: m[1], label: m[1] } : null;
    if (last) list.push(last);
  }
  return list;
}

const devices = () => new Promise((ok, no) => {
  execFile(FFMPEG, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'],
    { windowsHide: true, timeout: 10000 }, (err, _out, text) => {
      const list = parse(String(text));
      if (!list.length && err && typeof err.code === 'string') return no(err);
      ok(list);
    });
});

function stop(id) { const p = procs.get(id); procs.delete(id); p?.kill(); }

function start(id, dev, onData, onError) {
  stop(id);
  const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'dshow', '-audio_buffer_size', '50',
    '-i', 'audio=' + dev, '-ac', '2', '-ar', '44100', '-f', 's16le', '-flush_packets', '1', 'pipe:1'], { windowsHide: true });
  procs.set(id, p);
  let rest = Buffer.alloc(0), err = '';
  p.stdout.on('data', d => {
    if (procs.get(id) !== p) return;
    const b = Buffer.concat([rest, d]), n = b.length - b.length % 4; // 4 bytes = una muestra estéreo
    rest = b.subarray(n);
    if (n) onData(new Uint8Array(b.subarray(0, n)));
  });
  p.stderr.on('data', d => { err = (err + d).slice(-300); });
  p.on('error', e => { err = e.message; });
  p.on('close', () => { if (procs.get(id) !== p) return; procs.delete(id); onError(err.trim() || 'la captura se cerró'); });
}

const stopAll = () => [...procs.keys()].forEach(stop);
module.exports = { devices, start, stop, stopAll, parse };
