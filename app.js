const $ = id => document.getElementById(id);
const FIELDS = ['host', 'port', 'mount', 'user', 'pass', 'name', 'bitrate'];
const read = () => Object.fromEntries(FIELDS.map(k => [k, $(k).value]));
const log = m => { const p = document.createElement('div'); p.textContent = new Date().toLocaleTimeString() + '  ' + m; $('log').prepend(p); if ($('log').childElementCount > 200) $('log').lastChild.remove(); };
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };

const ctx = new AudioContext({ sampleRate: 44100 });
const bus = ctx.createGain(), tap = ctx.createScriptProcessor(4096, 2, 2);
bus.connect(tap); tap.connect(ctx.destination); // la salida queda en silencio
let encoder = null, on = false, title = '', liveSince = 0;
let recorder = null, since = 0;
const send = (to, out) => { if (out.length) to(out.slice()); };
// LAME real (WebAssembly). La salida se copia porque el codificador reutiliza su memoria.
const wasm = api.wasm().then(b => WebAssembly.compile(b));
async function newEncoder() {
  const e = await WasmMediaEncoder.createEncoder('audio/mpeg', await wasm);
  e.configure({ sampleRate: 44100, channels: 2, bitrate: +$('bitrate').value });
  return e;
}
const pcm = f => f.map(v => Math.max(-1, Math.min(1, v)));
tap.onaudioprocess = e => {
  if (!encoder && !recorder) return;
  const l = pcm(e.inputBuffer.getChannelData(0)), r = pcm(e.inputBuffer.getChannelData(1));
  if (encoder) send(api.audio, encoder.encode([l, r]));
  if (recorder) send(api.recData, recorder.encode([l, r]));
};

const ready = ctx.audioWorklet.addModule('worklet.js');
function strip(id) {
  const box = $(id);
  box.insertAdjacentHTML('beforeend', `<div class="top"><span>${box.dataset.name}</span><output></output></div><canvas width="396" height="18" aria-label="Medidor"></canvas><input type="range" min="0" max="150" aria-label="Volumen ${box.dataset.name}">`);
  const sel = $(id + 'dev'), [cv, vol, val] = ['canvas', 'input', 'output'].map(q => box.querySelector(q));
  const gain = ctx.createGain(), an = ctx.createAnalyser(), buf = new Float32Array(an.fftSize = 2048), g = cv.getContext('2d');
  gain.connect(an); gain.connect(bus);
  let node, turn = 0;
  vol.value = store(id + 'vol') ?? 100;
  const setVol = () => { gain.gain.value = vol.value / 100; val.textContent = vol.value + ' %'; store(id + 'vol', vol.value); };
  vol.oninput = setVol; setVol();
  api.onCapture(id, data => node?.port.postMessage(new Int16Array(data.buffer, data.byteOffset, data.length / 2)), m => log(box.dataset.name + ': ' + m));
  async function use(dev) {
    const mine = ++turn;
    node?.disconnect(); node = null; api.capStop(id);
    if (!dev) return;
    try {
      await ready;
      if (mine !== turn) return;
      node = new AudioWorkletNode(ctx, 'entrada', { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(gain);
      await ctx.resume();
      api.capStart(id, dev);
      log(`${box.dataset.name}: ${sel.selectedOptions[0].text} (captura directa FFmpeg)`);
    } catch (e) { log('No se pudo abrir la entrada: ' + e.message); }
  }
  sel.onchange = () => { store(id + 'dev', sel.value); use(sel.value); };
  let hold = 0;
  setInterval(() => {
    an.getFloatTimeDomainData(buf);
    const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const level = Math.max(0, 1 + 20 * Math.log10(peak || 1e-6) / 48);
    hold = Math.max(level, hold - 0.012);
    g.clearRect(0, 0, 396, 18);
    for (let i = 0; i < 44; i++) {
      const lit = i / 44 < level || i === Math.ceil(hold * 44) - 1;
      g.fillStyle = i > 39 ? (lit ? '#ff4d6d' : '#3a1620') : i > 33 ? (lit ? '#f5c451' : '#33270f') : lit ? `hsl(${265 + i} 90% ${58 + i / 3}%)` : '#221a2e';
      g.fillRect(i * 9, 0, 7, 18);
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
  try { const list = await api.devices(); strips.forEach(f => f(list)); }
  catch (e) { log('No se pudieron listar las entradas: ' + e.message); }
}

$('save').onclick = () => api.save(read()).then(() => log('Datos guardados'), e => log('No se guardó: ' + e.message));
$('go').onclick = async () => {
  if (on) { api.stop(); return; }
  if (!$('host').value.trim()) { openSettings(); return; }
  await ctx.resume();
  api.connect(read());
};
$('rec').onclick = async () => {
  $('rec').disabled = true;
  try {
    if (recorder) {
      send(api.recData, recorder.finalize()); recorder = null;
      await api.rec(false); log('Grabación guardada');
    } else {
      await ctx.resume();
      const enc = await newEncoder();
      const file = await api.rec(true);
      recorder = enc; since = Date.now();
      log('Grabando en ' + file);
    }
  } catch (e) { log('No se pudo grabar: ' + e.message); }
  $('rec').disabled = false; clock();
};
function clock() {
  const s = Math.floor((Date.now() - since) / 1000);
  $('rec').textContent = recorder ? 'Detener ' + new Date(s * 1000).toISOString().slice(11, 19) : 'Grabar';
  $('rec').classList.toggle('on', !!recorder);
}
setInterval(clock, 500);
function updateUptime() {
  const seconds = liveSince ? Math.floor((Date.now() - liveSince) / 1000) : 0;
  const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
  const secs = String(seconds % 60).padStart(2, '0');
  $('uptime').textContent = `${hours}:${minutes}:${secs}`;
}
setInterval(updateUptime, 500);
function openSettings() { api.size(true); $('settings').showModal(); }
$('gear').onclick = openSettings;
$('close').onclick = () => $('settings').close();
$('settings').onclose = () => api.size(false);
$('folder').onclick = () => api.folder();
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-pressed', x === b));
  document.querySelectorAll('.page').forEach(p => p.hidden = p.id !== b.dataset.tab);
});
let session = 0;
api.onState((s, m) => {
  if (m) log(m);
  if (!s) return;
  const wasLive = document.body.classList.contains('live');
  on = s !== 'off';
  if (s === 'live' && !wasLive) liveSince = Date.now();
  if (s !== 'live') liveSince = 0;
  // Codificador nuevo en cada conexión
  encoder = null;
  const mine = ++session;
  if (s === 'live') newEncoder().then(e => { if (mine === session) encoder = e; }, e => log('No se pudo crear el codificador: ' + e.message));
  document.body.classList.toggle('live', s === 'live');
  $('lamp').textContent = { live: 'Al aire', wait: 'Conectando', off: 'Fuera del aire' }[s];
  $('go').textContent = on ? 'Desconectar' : 'Conectar';
  FIELDS.forEach(k => $(k).disabled = on);
  if (s === 'live' && title) api.meta(title);
  updateUptime();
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
    const song = s.titulo || s.alAire;
    if (s.sonando && song && song !== title) { title = song; api.meta(title); }
  } catch { if (linked) $('now').textContent = 'Studio no responde. Ábrelo y activa el vínculo.'; }
  finally { busy = false; }
}, 2000);

api.load().then(c => FIELDS.forEach(k => { if (c[k]) $(k).value = c[k]; }));
$('url').value = store('link') || ''; if ($('url').value) setLink(true);
devices();
navigator.mediaDevices.ondevicechange = devices;
