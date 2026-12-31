const $ = id => document.getElementById(id);
const FIELDS = ['host', 'port', 'mount', 'user', 'pass', 'name', 'bitrate'];
const log = m => { const p = document.createElement('div'); p.textContent = new Date().toLocaleTimeString('es', { hour12: false }) + '  ●  ' + m;
  const bad = /^(Error|No se|Rechazado|Conexión cerrada)|no responde/i.test(m); if (m === 'Al aire') p.className = 'ok'; if (bad) p.className = 'bad';
  if (bad || m === 'Al aire') { $('health').textContent = bad ? '! Revisar' : '✓ Sistema operativo'; $('health').className = bad ? 'bad' : ''; } $('log').prepend(p); if ($('log').childElementCount > 200) $('log').lastChild.remove(); };
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };

let on = false, title = '', liveSince = 0;
let recording = false, since = 0;
// Volúmenes: general en la pantalla principal; música y micrófono en Audio.
function volume(id) {
  const el = $(id + 'vol');
  el.value = store(id + 'vol') ?? 100;
  const set = () => { api.gain(id, el.value / 100); $(id + 'out').textContent = el.value + ' %'; store(id + 'vol', el.value); };
  el.oninput = set; set();
}
['master', 'music', 'mic'].forEach(volume);
function input(id, name) {
  const sel = $(id + 'dev');
  api.onCapture(id, () => {}, m => log(name + ': ' + m));
  const use = () => { api.capStop(id); if (sel.value) { api.capStart(id, sel.value); log(name + ': ' + sel.selectedOptions[0].text); } };
  sel.onchange = () => { store(id + 'dev', sel.value); use(); };
  return list => {
    sel.replaceChildren(new Option('Sin entrada', ''), ...list.map(d => new Option(d.label || 'Entrada de audio', d.deviceId)));
    const saved = store(id + 'dev');
    sel.value = list.some(d => d.deviceId === saved) ? saved : '';
    use();
  };
}
const inputs = [input('music', 'Música'), input('mic', 'Micrófono')];
async function devices() {
  try { const list = await api.devices(); inputs.forEach(f => f(list)); }
  catch (e) { log('No se pudieron listar las entradas: ' + e.message); }
}

// Medidores L/R, espectro y onda del panel "Reproduciendo"
const pen = id => $(id).getContext('2d');
const M = pen('meters'), S = pen('spec'), W = pen('wave'), bars = Array(16).fill(0), lv = [0, 0];
const scale = v => Math.max(0, Math.min(1, 1 + 20 * Math.log10(v || 1e-6) / 60));
function draw({ peak, bands }) {
  M.clearRect(0, 0, 270, 48); S.clearRect(0, 0, 144, 90); W.clearRect(0, 0, 150, 50);
  peak.forEach((v, c) => {
    lv[c] = Math.max(scale(v), lv[c] - 0.04);
    for (let s = 0; s < 36; s++) {
      M.fillStyle = s < lv[c] * 36 ? (s > 32 ? '#ff3d5e' : s > 25 ? '#ffc933' : '#19e65c') : '#2a1c45';
      M.fillRect(s * 7.5, c * 28 + 2, 5.5, 16);
    }
    $('pct' + c).textContent = Math.round(lv[c] * 100) + ' %';
  });
  bars.forEach((old, i) => {
    bars[i] = Math.max(scale(Math.max(bands[2 * i], bands[2 * i + 1])), old - 0.06);
    for (let s = 0; s < 15; s++) {
      S.fillStyle = s < bars[i] * 15 ? (s > 9 ? '#e066ff' : '#8b2cf5') : '#1c1030';
      S.fillRect(i * 9, 85 - s * 6, 7, 4);
    }
  });
  bands.forEach((v, i) => { const h = 2 + scale(v) * 46; W.fillStyle = '#a23cff'; W.fillRect(i * 4.7, 25 - h / 2, 2.5, h); });
}
draw({ peak: [0, 0], bands: Array(32).fill(0) });
api.onLevel(draw);

// Temas
const THEMES = { neutro: 't-neutro', cabina: 't-def', anime: 't-anime' };
function theme(name) {
  if (!THEMES[name]) name = 'neutro';
  document.body.classList.toggle('anime', name === 'anime');
  document.body.classList.toggle('cabina', name === 'cabina');
  store('theme', name);
  for (const [n, id] of Object.entries(THEMES)) $(id).setAttribute('aria-pressed', n === name);
}
for (const [n, id] of Object.entries(THEMES)) $(id).onclick = () => theme(n);
theme(store('theme'));

// Emisoras guardadas
let stations = [], chosen = -1;
const current = () => stations[chosen];
const persist = () => api.save({ stations, sel: chosen }).catch(e => log('No se guardó: ' + e.message));
function renderStations() {
  for (const id of ['station', 'pick']) {
    $(id).replaceChildren(new Option('Selecciona una emisora…', -1), ...stations.map((s, i) => new Option(s.name || s.host, i)));
    $(id).value = chosen;
  }
  $('current').textContent = current() ? current().name || current().host : 'Sin emisora';
  $('del').disabled = on || !current();
}
function choose(i) {
  chosen = +i;
  FIELDS.forEach(k => { $(k).value = current()?.[k] ?? ({ port: 80, user: 'source', bitrate: 128 }[k] ?? ''); });
  renderStations();
}
$('station').onchange = () => { choose($('station').value); persist(); };
$('new').onclick = () => { choose(-1); $('form').open = true; };
$('save').onclick = () => {
  const s = Object.fromEntries(FIELDS.map(k => [k, $(k).value.trim()]));
  if (!s.name || !s.host) { log('Falta el nombre o la dirección'); $('note').textContent = 'Escribe el nombre y la dirección.'; return; }
  if (current()) stations[chosen] = s; else chosen = stations.push(s) - 1;
  $('note').textContent = 'Emisora guardada.'; renderStations(); persist();
};
$('del').onclick = () => {
  if ($('del').dataset.sure !== '1') { $('del').dataset.sure = '1'; $('del').textContent = 'Toca otra vez para borrar'; return; }
  delete $('del').dataset.sure; $('del').textContent = 'Borrar';
  stations.splice(chosen, 1); choose(-1); persist();
};
$('go').onclick = () => {
  if (on) api.stop();
  else if (current()) api.connect(current());
  else { renderStations(); $('chooser').showModal(); }
};
$('use').onclick = () => {
  if (+$('pick').value < 0) return;
  choose($('pick').value); persist(); $('chooser').close(); api.connect(current());
};
$('add').onclick = () => { $('chooser').close(); openSettings(); $('new').onclick(); };
$('cancel').onclick = () => $('chooser').close();
$('rec').onclick = async () => {
  $('rec').disabled = true;
  try {
    if (recording) {
      await api.rec(false); recording = false; log('Grabación guardada');
    } else {
      const file = await api.rec(true, current()?.bitrate || 128);
      recording = true; since = Date.now(); log('Grabando en ' + file);
    }
  } catch (e) { log('No se pudo grabar: ' + e.message); }
  $('rec').disabled = false; clock();
};
function clock() {
  const s = Math.floor((Date.now() - since) / 1000);
  $('rec').textContent = recording ? 'Detener ' + new Date(s * 1000).toISOString().slice(11, 19) : 'Grabar';
  $('rec').classList.toggle('on', !!recording);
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
api.onState((s, m) => {
  if (m) log(m);
  if (!s) return;
  const wasLive = document.body.classList.contains('live');
  on = s !== 'off';
  if (s === 'live' && !wasLive) liveSince = Date.now();
  if (s !== 'live') liveSince = 0;
  document.body.classList.toggle('live', s === 'live');
  $('lamp').textContent = { live: 'TRANSMISIÓN ACTIVA', wait: 'CONECTANDO…', off: 'FUERA DEL AIRE' }[s];
  $('conn').textContent = { live: 'Conectado al servidor', wait: 'Conectando…', off: 'Desconectado' }[s];
  $('go').textContent = on ? 'Desconectar' : 'Conectar';
  [...FIELDS, 'station', 'new', 'save'].forEach(k => $(k).disabled = on);
  $('del').disabled = on || !current();
  if (s === 'live' && title) api.meta(title);
  updateUptime();
});

let linked = false, busy = false;
function setLink(v) { linked = v; title = ''; $('link').textContent = v ? 'Desvincular' : 'Vincular'; $('now').textContent = v ? 'Buscando Studio…' : 'Sin vincular'; $('next').textContent = ''; $('eyebrow').textContent = 'REPRODUCIENDO AHORA'; store('link', v ? $('url').value : ''); }
$('link').onclick = () => setLink(!linked && !!$('url').value.trim());
setInterval(async () => {
  if (!linked || busy) return;
  busy = true;
  try {
    const s = await api.studio($('url').value.trim());
    if (!linked) return;
    $('eyebrow').textContent = s.sonando ? 'REPRODUCIENDO AHORA' : 'EN PAUSA';
    $('now').textContent = s.alAire || '—'; $('next').textContent = 'Siguiente: ' + (s.siguiente || '—');
    const song = s.titulo || s.alAire;
    if (s.sonando && song && song !== title) { title = song; api.meta(title); }
  } catch { if (linked) $('now').textContent = 'Studio no responde. Ábrelo y activa el vínculo.'; }
  finally { busy = false; }
}, 2000);

api.load().then(d => { stations = d.stations; choose(stations[d.sel] ? d.sel : -1); });
$('url').value = store('link') || ''; if ($('url').value) setLink(true);
devices();
navigator.mediaDevices.ondevicechange = devices;
