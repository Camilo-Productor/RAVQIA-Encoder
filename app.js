const $ = id => document.getElementById(id);
const FIELDS = ['host', 'port', 'mount', 'user', 'pass', 'name', 'bitrate'];
const read = () => Object.fromEntries(FIELDS.map(k => [k, $(k).value]));
const log = m => { const p = document.createElement('div'); p.textContent = new Date().toLocaleTimeString() + '  ' + m; $('log').prepend(p); if ($('log').childElementCount > 200) $('log').lastChild.remove(); };
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };

const ctx = new AudioContext({ sampleRate: 44100 });
const bus = ctx.createGain(), tap = ctx.createScriptProcessor(4096, 2, 2);
bus.connect(tap); tap.connect(ctx.destination); // la salida queda en silencio
let encoder = null, on = false, title = '';
const pcm = f => Int16Array.from(f, v => Math.max(-1, Math.min(1, v)) * 32767);
tap.onaudioprocess = e => {
  if (!encoder) return;
  const out = encoder.encodeBuffer(pcm(e.inputBuffer.getChannelData(0)), pcm(e.inputBuffer.getChannelData(1)));
  if (out.length) api.audio(new Uint8Array(out.buffer, out.byteOffset, out.length));
};

function strip(id) {
  const box = $(id);
  box.insertAdjacentHTML('beforeend', `<select aria-label="Entrada"></select><div class="fader"><canvas width="30" height="240" aria-label="Medidor"></canvas><input type="range" min="0" max="150" aria-label="Volumen"></div><output></output>`);
  const [sel, cv, vol, val] = ['select', 'canvas', 'input', 'output'].map(q => box.querySelector(q));
  const gain = ctx.createGain(), an = ctx.createAnalyser(), buf = new Float32Array(an.fftSize = 2048), g = cv.getContext('2d');
  gain.connect(an); gain.connect(bus);
  let src, stream, turn = 0;
  vol.value = store(id + 'vol') ?? 100;
  const setVol = () => { gain.gain.value = vol.value / 100; val.textContent = vol.value + ' %'; store(id + 'vol', vol.value); };
  vol.oninput = setVol; setVol();
  async function use(dev) {
    const mine = ++turn;
    src?.disconnect(); stream?.getTracks().forEach(t => t.stop());
    if (!dev) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: dev }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (mine !== turn) return s.getTracks().forEach(t => t.stop());
      stream = s; src = ctx.createMediaStreamSource(s); src.connect(gain);
    } catch (e) { log('No se pudo abrir la entrada: ' + e.message); }
  }
  sel.onchange = () => { store(id + 'dev', sel.value); use(sel.value); };
  setInterval(() => {
    an.getFloatTimeDomainData(buf);
    const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const level = Math.max(0, 1 + 20 * Math.log10(peak || 1e-6) / 48);
    for (let i = 0; i < 24; i++) {
      g.fillStyle = i / 24 < level ? (i > 21 ? '#ff4d6d' : i > 17 ? '#f5c451' : '#a855f7') : '#261d33';
      g.fillRect(0, 232 - i * 10, 30, 8);
    }
  }, 50);
  return devices => {
    sel.replaceChildren(new Option('Sin entrada', ''), ...devices.map(d => new Option(d.label || 'Entrada de audio', d.deviceId)));
    const saved = store(id + 'dev');
    sel.value = devices.some(d => d.deviceId === saved) ? saved : '';
    use(sel.value);
  };
}
const strips = [strip('music'), strip('mic')];
async function devices() {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  strips.forEach(f => f(list));
}

$('save').onclick = () => api.save(read()).then(() => log('Datos guardados'), e => log('No se guardó: ' + e.message));
$('go').onclick = async () => {
  if (on) { api.stop(); return; }
  await ctx.resume();
  api.connect(read());
};
api.onState((s, m) => {
  if (m) log(m);
  if (!s) return;
  on = s !== 'off';
  // Codificador nuevo en cada conexión
  encoder = s === 'live' ? new lamejs.Mp3Encoder(2, 44100, +$('bitrate').value) : null;
  document.body.classList.toggle('live', s === 'live');
  $('lamp').textContent = { live: 'Al aire', wait: 'Conectando', off: 'Fuera del aire' }[s];
  $('go').textContent = on ? 'Desconectar' : 'Conectar';
  FIELDS.forEach(k => $(k).disabled = on);
  if (s === 'live' && title) api.meta(title);
});

let linked = false, busy = false;
function setLink(v) { linked = v; title = ''; $('link').textContent = v ? 'Desvincular' : 'Vincular'; $('now').textContent = v ? 'Buscando Studio…' : 'Sin vincular'; store('link', v ? $('url').value : ''); }
$('link').onclick = () => setLink(!linked && !!$('url').value.trim());
setInterval(async () => {
  if (!linked || busy) return;
  busy = true;
  try {
    const s = await api.studio($('url').value.trim());
    if (!linked) return;
    $('now').textContent = `${s.sonando ? 'Sonando' : 'En pausa'}: ${s.alAire || '—'}. Sigue: ${s.siguiente || '—'}`;
    if (s.sonando && s.alAire && s.alAire !== title) { title = s.alAire; api.meta(title); }
  } catch { if (linked) $('now').textContent = 'Studio no responde. Ábrelo y activa el vínculo.'; }
  finally { busy = false; }
}, 2000);

api.load().then(c => FIELDS.forEach(k => { if (c[k]) $(k).value = c[k]; }));
$('url').value = store('link') || ''; if ($('url').value) setLink(true);
navigator.mediaDevices.getUserMedia({ audio: true }).then(s => s.getTracks().forEach(t => t.stop())).catch(e => log('Sin acceso al audio: ' + e.message)).finally(devices);
navigator.mediaDevices.ondevicechange = devices;
