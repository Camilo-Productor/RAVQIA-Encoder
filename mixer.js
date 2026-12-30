// Mezcla y codifica en el proceso principal, sin Web Audio de por medio.
// La entrada "maestra" (música, o micrófono si no hay música) marca el ritmo.
const { createMp3Encoder } = require('wasm-media-encoders');
const gain = { music: 1, mic: 1, master: 1 }, queue = { music: [], mic: [] }, active = new Set();
const outs = {}; // live y rec: { enc, write }
let primed = false, onLevel = () => {};
let peak = [0, 0];
const last = new Float32Array(1024);
// Espectro: energía en 32 frecuencias repartidas de 50 Hz a 14 kHz (Goertzel).
function spectrum() {
  return Array.from({ length: 32 }, (_, b) => {
    const k = 2 * Math.cos(2 * Math.PI * 50 * 280 ** (b / 31) / 44100);
    let a = 0, c = 0;
    for (let i = 0; i < 1024; i++) { const v = last[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / 1023)) + k * a - c; c = a; a = v; }
    return Math.sqrt(Math.max(0, a * a + c * c - k * a * c)) / 256;
  });
}

const setActive = (id, on) => { active[on ? 'add' : 'delete'](id); queue[id] = []; primed = false; };
function push(id, bytes) {
  const s = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1);
  const master = active.has('music') ? 'music' : 'mic';
  if (id !== master) {
    const q = queue[id];
    for (const v of s) q.push(v);
    if (q.length > 44100) q.splice(0, q.length - 17640); // no acumular más de 0,5 s
    return;
  }
  const other = id === 'music' ? 'mic' : 'music', q = queue[other];
  if (q.length >= 8820) primed = true; // 0,1 s de reserva
  const mix = primed ? q.splice(0, s.length) : [];
  if (mix.length < s.length) primed = false;
  const n = s.length >> 1, l = new Float32Array(n), r = new Float32Array(n);
  const clip = v => Math.max(-1, Math.min(1, v * gain.master / 32768));
  for (let i = 0; i < n; i++) {
    l[i] = clip(s[2 * i] * gain[id] + (mix[2 * i] || 0) * gain[other]);
    r[i] = clip(s[2 * i + 1] * gain[id] + (mix[2 * i + 1] || 0) * gain[other]);
  }
  for (let i = 0; i < n; i++) { peak[0] = Math.max(peak[0], Math.abs(l[i])); peak[1] = Math.max(peak[1], Math.abs(r[i])); }
  if (n >= 1024) for (let i = 0; i < 1024; i++) last[i] = (l[n - 1024 + i] + r[n - 1024 + i]) / 2;
  else { last.copyWithin(0, n); for (let i = 0; i < n; i++) last[1024 - n + i] = (l[i] + r[i]) / 2; }
  for (const o of Object.values(outs)) { const b = o.enc.encode([l, r]); if (b.length) o.write(Buffer.from(b)); }
}
async function open(name, bitrate, write) {
  const enc = await createMp3Encoder();
  enc.configure({ sampleRate: 44100, channels: 2, bitrate: +bitrate });
  outs[name] = { enc, write };
}
function close(name, flush) {
  const o = outs[name]; delete outs[name];
  if (o && flush) o.write(Buffer.from(o.enc.finalize()));
}
setInterval(() => { onLevel({ peak, bands: spectrum() }); peak = [0, 0]; last.forEach((v, i) => { last[i] = v * 0.6; }); }, 50);
module.exports = { gain, push, setActive, open, close, levels: f => { onLevel = f; } };
