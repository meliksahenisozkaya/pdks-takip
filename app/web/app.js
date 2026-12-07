'use strict';
/* ========= Yardımcılar ========= */
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const DAYS_LONG = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parseT(t) { return new Date(t.replace(' ', 'T')); }
function addDays(s, n) { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); }
function todayStr() { return ymd(new Date()); }
function trDate(s) { const d = new Date(s + 'T12:00:00'); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear(); }
function trDateLong(s) { const d = new Date(s + 'T12:00:00'); return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' + DAYS_LONG[d.getDay()]; }
function hm(t) { return t.slice(11, 16); }
function toMin(hhmm) { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); }
function dur(min) { if (min == null || isNaN(min)) return '–'; min = Math.round(min); if (min <= 0) return '0'; const h = Math.floor(min / 60), m = min % 60; return h ? (m ? `${h} sa ${m} dk` : `${h} sa`) : `${m} dk`; }
function durHM(min) { if (!min || min <= 0) return '0:00'; min = Math.round(min); return Math.floor(min / 60) + ':' + pad(min % 60); }
function ago(iso) {
  if (!iso) return 'hiç';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'az önce';
  if (s < 3600) return Math.floor(s / 60) + ' dk önce';
  if (s < 86400) return Math.floor(s / 3600) + ' sa önce';
  return Math.floor(s / 86400) + ' gün önce';
}

function toast(msg, kind = '', ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast ' + kind;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
function modal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.dataset.close != null) closeModal(); });
function confirmBox(title, text, okText = 'Evet', danger = false) {
  return new Promise(res => {
    modal(`<h3>${esc(title)}</h3><p class="muted">${text}</p><div class="modal-actions"><button class="btn ghost" id="cNo">Vazgeç</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cYes">${esc(okText)}</button></div>`);
    $('#cNo').onclick = () => { closeModal(); res(false); };
    $('#cYes').onclick = () => { closeModal(); res(true); };
  });
}

/* ========= API ========= */
let TOKEN = localStorage.getItem('pdks_token') || '';
async function api(path, data) {
  const opt = { headers: { 'x-pdks-token': TOKEN } };
  if (data !== undefined) { opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(data); }
  const r = await fetch(path, opt);
  let j = {}; try { j = await r.json(); } catch { }
  if (r.status === 401 && j.error === 'login') { showLogin(j.needSetup); throw new Error('Oturum gerekli'); }
  if (!r.ok) throw new Error(j.error || ('Sunucu hatası ' + r.status));
  return j;
}
const save = data => api('/api/save', data);

/* ========= Durum ========= */
const S = {
  settings: null, personnel: [], logs: [], bridge: null, bridgeKey: '', pending: [],
  range: { from: '', to: '' }, tab: 'today', day: todayStr(),
};
const R = () => S.settings.rules;

async function load(from, to) {
  const j = await api('/api/data?from=' + from + '&to=' + to + (S.firstLog === undefined ? '&first=1' : ''));
  S.settings = j.settings; S.personnel = j.personnel || []; S.logs = j.logs || [];
  if (j.firstLog !== undefined && (S.firstLog === undefined || j.firstLog)) S.firstLog = j.firstLog; S.bridge = j.bridge; S.bridgeKey = j.bridgeKey; S.pending = j.pending || [];
  S.range = { from: j.from, to: j.to };
  if (j.period) { S.openPeriod = j.period; S.periods = j.periods || [j.period]; S.closedPeriods = j.closedPeriods || []; if (!S.period) S.period = j.period; renderPeriods(); }
  renderHeader();
  return j;
}
// Gerekli aralığı kapsayacak şekilde veri getir
async function ensure(from, to, force) {
  if (!force && S.settings && S.range.from <= from && S.range.to >= to) return;
  const f = from < S.range.from || !S.range.from ? from : S.range.from;
  const t = to > S.range.to || !S.range.to ? to : S.range.to;
  await load(force ? from : f, force ? to : t);
}

/* ========= Kişiler ========= */
function person(u) { return S.personnel.find(p => Number(p.id) === Number(u)); }
function pname(u) { const p = person(u); return p && p.name ? p.name : 'No ' + u; }
function activePeople() { return S.personnel.filter(p => p.active !== false).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'tr') || a.id - b.id); }
function shiftOf(p) {
  const r = R();
  return {
    start: (p && p.shiftStart) || r.shiftStart, end: (p && p.shiftEnd) || r.shiftEnd,
    brk: p && p.breakMin != null && p.breakMin !== '' ? Number(p.breakMin) : Number(r.breakMin),
    days: (p && Array.isArray(p.workDays) && p.workDays.length) ? p.workDays : r.workDays,
  };
}

/* ========= Hesaplama ========= */
// Okutmanın ait olduğu iş günü (gece vardiyası için gün başlangıç saati)
function workDay(t) {
  const h = Number(t.slice(11, 13));
  const ds = Number(R().dayStartHour) || 0;
  return h < ds ? addDays(t.slice(0, 10), -1) : t.slice(0, 10);
}
// Kişi -> gün -> okutmalar (çift okutmalar ayıklanmış)
function groupLogs() {
  const dup = (Number(R().dupMin) || 0) * 60000;
  const g = {};
  for (const l of S.logs) {
    const d = workDay(l.t);
    ((g[l.u] = g[l.u] || {})[d] = g[l.u][d] || []).push(l);
  }
  for (const u in g) for (const d in g[u]) {
    const arr = g[u][d].sort((a, b) => (a.t < b.t ? -1 : 1));
    const out = [];
    for (const l of arr) {
      const last = out[out.length - 1];
      if (last && parseT(l.t) - parseT(last.t) < dup) { l.dup = true; continue; }
      l.dup = false; out.push(l);
    }
    out.forEach((l, i) => { l.dir = i % 2 === 0 ? 'G' : 'Ç'; });
    g[u][d] = out;
  }
  return g;
}

function dayCalc(p, d, punches, now) {
  const sh = shiftOf(p);
  const r = R();
  const dow = new Date(d + 'T12:00:00').getDay();
  const isWork = sh.days.map(Number).includes(dow);
  const today = todayStr();
  const res = { date: d, dow, isWork, in: null, out: null, worked: 0, late: 0, early: 0, ot: 0, status: '', cls: 'mut', count: punches ? punches.length : 0 };
  const startM = toMin(sh.start); let endM = toMin(sh.end); if (endM <= startM) endM += 1440;
  const expected = Math.max(0, endM - startM - sh.brk);
  res.expected = isWork ? expected : 0;

  if (!punches || !punches.length) {
    if (p && p.startDate && d < p.startDate) { res.status = '—'; return res; }
    if (!S.firstLog || d < S.firstLog) { res.status = isWork ? '—' : 'Tatil'; return res; }
    if (!isWork) { res.status = 'Tatil'; res.cls = 'mut'; return res; }
    if (d > today) { res.status = ''; return res; }
    if (d === today) {
      const nowM = now.getHours() * 60 + now.getMinutes();
      if (nowM < startM + Number(r.lateTol)) { res.status = 'Bekleniyor'; res.cls = 'mut'; return res; }
    }
    res.status = 'Gelmedi'; res.cls = 'bad'; res.absent = true; return res;
  }
  const first = punches[0], last = punches.length > 1 ? punches[punches.length - 1] : null;
  res.in = first.t; res.out = last ? last.t : null;
  const base = new Date(d + 'T00:00:00');
  const inM = (parseT(first.t) - base) / 60000;
  if (isWork && inM > startM + Number(r.lateTol)) res.late = inM - startM;
  if (last) {
    const outM = (parseT(last.t) - base) / 60000;
    let span = outM - inM;
    // Molayı sadece uzun çalışmada düş
    res.worked = Math.max(0, span >= 300 ? span - sh.brk : span);
    if (isWork && outM < endM - Number(r.earlyTol)) res.early = endM - outM;
    const extra = isWork ? res.worked - expected : res.worked;
    if (extra >= Number(r.minOvertime || 0) && extra > 0) res.ot = extra;
  }
  // Durum
  if (!last) {
    if (d === today) { res.status = 'İçeride'; res.cls = 'ok'; res.inside = true; }
    else { res.status = 'Çıkış yok'; res.cls = 'warn'; res.missing = true; }
  } else if (!isWork) { res.status = 'Tatil mesaisi'; res.cls = 'blue'; }
  else if (res.late && res.early) { res.status = 'Geç + erken'; res.cls = 'warn'; }
  else if (res.late) { res.status = 'Geç geldi'; res.cls = 'warn'; }
  else if (res.early) { res.status = 'Erken çıktı'; res.cls = 'warn'; }
  else { res.status = 'Tam'; res.cls = 'ok'; }
  // Çift sayıda değilse (ara çıkış/giriş) içeride mi?
  if (d === today && punches.length % 2 === 1 && last) { res.status = 'İçeride'; res.cls = 'ok'; res.inside = true; res.worked = 0; res.out = null; res.ot = 0; res.early = 0; }
  return res;
}

function allUserIds() {
  const ids = new Set(S.personnel.filter(p => p.active !== false).map(p => Number(p.id)));
  return [...ids];
}
function unknownIds() {
  const known = new Set(S.personnel.map(p => Number(p.id)));
  const c = {};
  for (const l of S.logs) if (!known.has(l.u)) c[l.u] = (c[l.u] || 0) + 1;
  return Object.keys(c).map(Number).sort((a, b) => a - b);
}

/* ========= Üst bilgi ========= */
function bridgeState() {
  const b = S.bridge || {};
  if (!b.lastSync) return { cls: 'warn', text: 'Cihaza bağlanılıyor…', online: true };
  if (!b.lastOk) return { cls: 'bad', text: 'Cihaza ulaşılamıyor (son deneme ' + b.lastSync.slice(11, 16) + ')', online: true };
  return { cls: 'ok', text: 'Cihaz bağlı, son çekim ' + b.lastSync.slice(11, 16), online: true };
}
function renderHeader() {
  if (S.settings && (S.settings.theme === 'koyu' || S.settings.theme === 'acik') && S.settings.theme !== (document.documentElement.dataset.theme === 'koyu' ? 'koyu' : 'acik')) applyMode(S.settings.theme);
  const name = S.settings.companyName || 'Personel Takibi';
  $('#brandName').innerHTML = 'Personel Takibi' + (S.settings.companyName ? '<small>' + esc(S.settings.companyName) + '</small>' : '');
  document.title = S.settings.companyName ? S.settings.companyName + ' personel takip' : 'Özkaya personel takip';
  const st = bridgeState();
  $('#bridgePill').className = 'bridge ' + st.cls;
  $('#bridgeText').textContent = st.text;
}

/* ========= Cihaz komutları ========= */
async function runCommand(type, label, data) {
  toast((label || 'İşlem') + ' yapılıyor…', '', 90000);
  const { id } = await save({ op: 'command', type, data });
  const until = Date.now() + 150000;
  while (Date.now() < until) {
    const r = await save({ op: 'result', id });
    if (r.done) {
      if (r.result.ok) toast((label || 'Komut') + ' tamam', 'ok'); else toast('Hata: ' + r.result.error, 'bad', 8000);
      return r.result;
    }
    await new Promise(r => setTimeout(r, 500));
  }
  toast('Cihaz yanıt vermedi. Daha sonra tekrar deneyin.', 'bad', 6000);
  return null;
}

$('#syncBtn').onclick = async () => {
  const b = $('#syncBtn'); b.disabled = true;
  try {
    const r = await runCommand('sync', 'Cihazdan çekme');
    if (r && r.ok) { toast(r.data && r.data.added ? r.data.added + ' yeni kayıt geldi' : 'Yeni kayıt yok', 'ok'); }
    await ensure(S.range.from, S.range.to, true); render();
  } catch (e) { toast(e.message, 'bad'); }
  b.disabled = false;
};

/* ========= Sekmeler ========= */
$$('#tabs button').forEach(b => b.onclick = () => go(b.dataset.tab));
function go(tab) {
  S.tab = tab;
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + tab));
  location.hash = tab;
  render();
  window.scrollTo(0, 0);
}
async function render() {
  try {
    if (S.tab === 'today') await renderToday();
    else if (S.tab === 'logs') await renderLogs();
    else if (S.tab === 'report') await renderReport();
    else if (S.tab === 'people') await renderPeople();
    else if (S.tab === 'settings') renderSettings();
  } catch (e) { if (e.message !== 'Oturum gerekli') toast(e.message, 'bad'); }
}

/* ========= BUGÜN ========= */
$('#dayPick').onchange = e => { S.day = e.target.value || todayStr(); render(); };
$('#dayPrev').onclick = () => { S.day = addDays(S.day, -1); render(); };
$('#dayNext').onclick = () => { S.day = addDays(S.day, 1); render(); };

const SLOT_SHORT = ['Giriş', 'Çay', 'Dönüş', 'Öğle', 'Dönüş', 'Çay', 'Dönüş', 'Çıkış'];
async function renderToday() {
  const d = S.day;
  await ensure(addDays(d, -1), addDays(d, 1));
  $('#dayPick').value = d;
  $('#todayTitle').textContent = d === todayStr() ? 'Bugün, ' + trDateLong(d) : trDateLong(d);
  const g = groupLogs(); const now = new Date();
  const people = activePeople();
  const rows = people.map(p => { const pu = (g[p.id] || {})[d] || []; return { p, pu, c: dayCalc(p, d, pu, now), sl: slotDay(pu, d < todayStr(), p, d) }; });
  const unk = unknownIds().filter(u => g[u] && g[u][d]);
  const inside = rows.filter(x => x.c.inside).length;
  const came = rows.filter(x => x.c.count > 0).length;
  const late = rows.filter(x => x.c.late > 0).length;
  const absent = rows.filter(x => x.c.absent).length;
  const missing = rows.filter(x => x.c.missing).length;
  const isToday = d === todayStr();
  $('#todayStats').innerHTML = [
    isToday ? `<span class="t-ok"><b>${inside}</b>içeride</span>` : '',
    `<span><b>${came}</b>${people.length} kişiden geldi</span>`,
    `<span class="t-warn"><b>${late}</b>geç kaldı</span>`,
    `<span class="t-bad"><b>${absent}</b>gelmedi</span>`,
    missing ? `<span><b>${missing}</b>çıkış okutmadı</span>` : '',
  ].join('');

  const order = { 'İçeride': 0, 'Geç geldi': 1, 'Geç + erken': 1, 'Tam': 2, 'Erken çıktı': 2, 'Çıkış yok': 3, 'Tatil mesaisi': 4, 'Gelmedi': 5, 'Bekleniyor': 6, 'Tatil': 7 };
  rows.sort((a, b) => (order[a.c.status] ?? 9) - (order[b.c.status] ?? 9) || (a.p.name || '').localeCompare(b.p.name || '', 'tr'));
  const card = (name, sub, c, sl, n) => {
    const slots = sl.s.map((t, i) => `<div class="slot ${t ? 'f' : ''} ${t && (i === 0 || i === 7) ? 'io' : ''}"><em>${SLOT_SHORT[i]}</em><b>${t ? hm(t) : ''}</b></div>`).join('');
    const meta = [`<span class="st ${c.cls}">${esc(c.status || 'Kayıt yok')}</span>`];
    if (c.late) meta.push(`<span>${dur(c.late)} geç</span>`);
    if (sl.net) meta.push(`<span>Net çalışma <b>${durHM(sl.net)}</b></span>`);
    if (sl.brk) meta.push(`<span>Mola <b>${durHM(sl.brk)}</b></span>`);
    if (n) meta.push(`<span>${n} okutma</span>`);
    return `<div class="tcard s-${c.cls}"><div class="who"><b>${esc(name)}</b><small>${sub}</small></div><div class="slots">${slots}</div><div class="meta">${meta.join('')}</div></div>`;
  };
  let html = rows.map(({ p, pu, c, sl }) => card(p.name || 'No ' + p.id, esc(p.dept || 'Personel no ' + p.id), c, sl, pu.length)).join('');
  if (unk.length) html += unk.map(u => card('No ' + u, 'Listede yok, <a href="#people">personele ekleyin</a>', { cls: 'mut', status: 'Tanımsız kişi' }, slotDay(g[u][d], d < todayStr(), null, d), g[u][d].length)).join('');
  if (!people.length && !unk.length) html = `<div class="panel empty">Personel listesi boş. Personel sayfasında "Cihazdan kişileri getir" ile başlayın.</div>`;
  $('#todayPeople').innerHTML = html;

  const feed = [];
  for (const u in g) if (g[u][d]) for (const l of g[u][d]) feed.push(l);
  feed.sort((a, b) => (a.t > b.t ? -1 : 1));
  $('#todayFeed').innerHTML = feed.length ? feed.slice(0, 60).map(l => `<div class="fitem"><span class="tm">${hm(l.t)}</span><span>${esc(pname(l.u))}</span><span class="tag ${l.dir === 'G' ? 'ok' : 'mut'}">${l.dir === 'G' ? 'Giriş' : 'Çıkış'}</span></div>`).join('')
    : '<div class="empty">Bu gün okutma yok.</div>';
}

/* ========= HAREKETLER ========= */
function fillUserSelect(sel, withAll = true) {
  const cur = sel.value;
  const ids = new Set([...S.personnel.map(p => Number(p.id)), ...unknownIds()]);
  const opts = [...ids].sort((a, b) => pname(a).localeCompare(pname(b), 'tr'));
  sel.innerHTML = (withAll ? '<option value="">Tümü</option>' : '') + opts.map(u => `<option value="${u}">${esc(pname(u))} (${u})</option>`).join('');
  if (cur && [...sel.options].some(o => o.value === cur)) sel.value = cur;
}
function setRange(kind, fromEl, toEl) {
  const t = todayStr(), d = new Date();
  let f = t, to = t;
  if (kind === 'week') { const dw = (d.getDay() + 6) % 7; f = addDays(t, -dw); }
  if (kind === 'month') f = t.slice(0, 8) + '01';
  if (kind === 'lastmonth') { const lm = new Date(d.getFullYear(), d.getMonth() - 1, 1); f = ymd(lm); to = ymd(new Date(d.getFullYear(), d.getMonth(), 0)); }
  fromEl.value = f; toEl.value = to;
}
$$('#tab-logs .chip').forEach(c => c.onclick = () => { setRange(c.dataset.range, $('#logFrom'), $('#logTo')); renderLogs(); });
['#logFrom', '#logTo', '#logUser'].forEach(s => $(s).onchange = () => renderLogs());

function logsInView() {
  const f = $('#logFrom').value, t = $('#logTo').value, u = $('#logUser').value;
  const g = groupLogs(); const out = [];
  for (const uid in g) {
    if (u && Number(u) !== Number(uid)) continue;
    for (const d in g[uid]) if (d >= f && d <= t) out.push(...g[uid][d].map(l => Object.assign({ day: d }, l)));
  }
  out.sort((a, b) => (a.t > b.t ? -1 : a.t < b.t ? 1 : 0));
  return out;
}
async function renderLogs() {
  if (!$('#logFrom').value) { if (S.period && String(S.period) !== todayStr().slice(0, 4)) { $('#logFrom').value = S.period + '-12-01'; $('#logTo').value = S.period + '-12-31'; } else setRange('week', $('#logFrom'), $('#logTo')); }
  const f = $('#logFrom').value, t = $('#logTo').value;
  await ensure(addDays(f, -1), addDays(t, 1));
  fillUserSelect($('#logUser'));
  const list = logsInView();
  const src = { C: 'Cihaz', M: 'Manuel', I: 'Eski kayıt' };
  $('#logsTbl tbody').innerHTML = list.map(l => `<tr>
    <td>${trDate(l.t.slice(0, 10))} <span class="muted small">${DAYS[new Date(l.t.slice(0, 10) + 'T12:00').getDay()]}</span></td>
    <td><b>${l.t.slice(11, 16)}</b><span class="muted small">${l.t.slice(16)}</span></td>
    <td>${esc(pname(l.u))}</td>
    <td><span class="tag ${l.dir === 'G' ? 'ok' : 'or'}">${l.dir === 'G' ? 'Giriş' : 'Çıkış'}</span></td>
    <td class="hide-sm"><span class="tag ${l.s === 'M' ? 'blue' : 'mut'}">${src[l.s] || l.s}</span>${l.n ? ' <span class="muted small">' + esc(l.n) + '</span>' : ''}</td>
    <td class="r"><button class="btn sm ghost" data-del="${l.u}|${l.t}" title="Sil">✕</button></td></tr>`).join('');
  $('#logsEmpty').classList.toggle('hidden', list.length > 0);
  $$('#logsTbl [data-del]').forEach(b => b.onclick = async () => {
    const [u, t] = b.dataset.del.split('|');
    if (!(await confirmBox('Kaydı sil', `${esc(pname(u))}, ${trDate(t.slice(0, 10))} ${t.slice(11, 16)} kaydı silinsin mi?`, 'Sil', true))) return;
    try { await save({ op: 'deleteLog', u, t }); S.logs = S.logs.filter(l => !(l.u === Number(u) && l.t === t)); toast('Silindi', 'ok'); renderLogs(); }
    catch (e) { toast(e.message, 'bad'); }
  });
}
$('#addLogBtn').onclick = () => {
  if (isClosedYear(S.period)) return toast(S.period + ' dönemi kapatıldı; kayıt eklenemez.', 'bad');
  const opts = activePeople().map(p => `<option value="${p.id}">${esc(p.name || 'No ' + p.id)} (${p.id})</option>`).join('');
  const n = new Date();
  modal(`<h3>Manuel kayıt ekle</h3><p class="muted small">Kart okutmayı unutan personel için giriş/çıkış ekleyin.</p>
    <div class="form">
      <label>Personel<select id="mU">${opts}</select></label>
      <div class="two"><label>Tarih<input type="date" id="mD" value="${todayStr()}"></label><label>Saat<input type="time" id="mT" value="${pad(n.getHours())}:${pad(n.getMinutes())}"></label></div>
      <label>Not (isteğe bağlı)<input id="mN" placeholder="Örn. kartını unuttu"></label>
    </div>
    <div class="modal-actions"><button class="btn ghost" data-close>Vazgeç</button><button class="btn primary" id="mSave">Ekle</button></div>`);
  $('#mSave').onclick = async () => {
    const u = $('#mU').value, t = $('#mD').value + ' ' + $('#mT').value + ':00';
    if (!u || !$('#mD').value || !$('#mT').value) return toast('Tüm alanları doldurun', 'bad');
    try {
      await save({ op: 'addLog', u, t, n: $('#mN').value });
      S.logs.push({ u: Number(u), t, s: 'M', n: $('#mN').value }); closeModal(); toast('Kayıt eklendi', 'ok'); render();
    } catch (e) { toast(e.message, 'bad'); }
  };
};
$('#logsCsv').onclick = () => {
  const list = logsInView();
  csv('hareketler_' + $('#logFrom').value + '_' + $('#logTo').value, [['Tarih', 'Saat', 'Personel No', 'Ad Soyad', 'Yön', 'Kaynak', 'Not'],
  ...list.map(l => [trDate(l.t.slice(0, 10)), l.t.slice(11), l.u, pname(l.u), l.dir === 'G' ? 'Giriş' : 'Çıkış', ({ C: 'Cihaz', M: 'Manuel', I: 'Eski kayıt' })[l.s] || l.s, l.n || ''])]);
};
function csv(name, rows) {
  const s = rows.map(r => r.map(v => { v = String(v == null ? '' : v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(';')).join('\r\n');
  if (MAC_HOST) { window.webkit.messageHandlers.host.postMessage({ type: 'saveFile', name: name + '.csv', content: '﻿' + s }); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + s], { type: 'text/csv;charset=utf-8' }));
  a.download = name + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ========= PUANTAJ ========= */
$('#repMonth').onchange = () => {
  const m = $('#repMonth').value; if (!m) return;
  const [y, mo] = m.split('-').map(Number);
  $('#repFrom').value = m + '-01';
  const last = ymd(new Date(y, mo, 0));
  $('#repTo').value = last > todayStr() ? todayStr() : last;
  renderReport();
};
['#repFrom', '#repTo', '#repUser'].forEach(s => $(s).onchange = () => { if (s !== '#repUser') $('#repMonth').value = ''; renderReport(); });

function reportData() {
  const f = $('#repFrom').value, t = $('#repTo').value, u = $('#repUser').value;
  const g = groupLogs(); const now = new Date();
  let people = activePeople();
  if (u) people = S.personnel.filter(p => Number(p.id) === Number(u));
  const days = []; for (let d = f; d <= t; d = addDays(d, 1)) { days.push(d); if (days.length > 400) break; }
  return people.map(p => {
    const rows = days.map(d => dayCalc(p, d, (g[p.id] || {})[d], now));
    const sum = { days: 0, worked: 0, ot: 0, lateN: 0, late: 0, earlyN: 0, early: 0, absent: 0, missing: 0, expected: 0, holidayDays: 0 };
    for (const r of rows) {
      if (r.count) sum.days++;
      if (r.count && !r.isWork) sum.holidayDays++;
      sum.worked += r.worked; sum.ot += r.ot; sum.expected += r.date <= todayStr() ? r.expected : 0;
      if (r.late) { sum.lateN++; sum.late += r.late; }
      if (r.early) { sum.earlyN++; sum.early += r.early; }
      if (r.absent) sum.absent++;
      if (r.missing) sum.missing++;
    }
    return { p, rows, sum };
  });
}
async function renderReport() {
  if (!$('#repFrom').value) { $('#repMonth').value = todayStr().slice(0, 7); $('#repMonth').onchange(); return; }
  const f = $('#repFrom').value, t = $('#repTo').value;
  await ensure(addDays(f, -1), addDays(t, 1));
  fillUserSelect($('#repUser'));
  const data = reportData();
  const title = `<div class="print-only"><h2>${esc(S.settings.companyName || '')} Puantaj Raporu</h2><p>${trDate(f)} – ${trDate(t)}</p></div>`;
  if (!data.length) { $('#repOut').innerHTML = '<div class="card empty">Personel yok.</div>'; return; }

  let html = title + punctualityCard(f, t) + `<div class="card nopad"><table class="tbl"><thead><tr>
    <th>Personel</th><th class="r">Gelinen gün</th><th class="r">Çalışma</th><th class="r">Fazla mesai</th>
    <th class="r">Geç kalma</th><th class="r hide-sm">Erken çıkış</th><th class="r">Gelmedi</th><th class="r hide-sm">Çıkış yok</th></tr></thead><tbody>`;
  const tot = { days: 0, worked: 0, ot: 0, lateN: 0, late: 0, earlyN: 0, early: 0, absent: 0, missing: 0 };
  for (const { p, sum } of data) {
    for (const k in tot) tot[k] += sum[k];
    html += `<tr class="click" data-u="${p.id}"><td><b>${esc(p.name || 'No ' + p.id)}</b> <span class="muted small">${p.id}</span></td>
      <td class="r">${sum.days}${sum.holidayDays ? ` <span class="muted small">(${sum.holidayDays} tatil)</span>` : ''}</td>
      <td class="r">${durHM(sum.worked)}</td><td class="r">${sum.ot ? '<b style="color:var(--blue)">' + durHM(sum.ot) + '</b>' : '–'}</td>
      <td class="r">${sum.lateN ? `<span style="color:var(--warn)">${sum.lateN} kez, ${dur(sum.late)}</span>` : '–'}</td>
      <td class="r hide-sm">${sum.earlyN ? `${sum.earlyN} kez, ${dur(sum.early)}` : '–'}</td>
      <td class="r">${sum.absent ? `<span style="color:var(--bad)">${sum.absent}</span>` : '–'}</td>
      <td class="r hide-sm">${sum.missing || '–'}</td></tr>`;
  }
  if (data.length > 1) html += `<tr class="sum"><td>Toplam</td><td class="r">${tot.days}</td><td class="r">${durHM(tot.worked)}</td><td class="r">${durHM(tot.ot)}</td><td class="r">${tot.lateN} kez</td><td class="r hide-sm">${tot.earlyN} kez</td><td class="r">${tot.absent}</td><td class="r hide-sm">${tot.missing}</td></tr>`;
  html += `</tbody></table></div><p class="muted small">Detay için personelin satırına tıklayın. Saatler "saat:dakika" olarak gösterilir.</p>`;

  // Tek kişi seçiliyse günlük detay
  const sel = $('#repUser').value;
  if (sel && data[0]) html += detailTable(data[0]);
  $('#repOut').innerHTML = html;
  $$('#repOut tr.click').forEach(tr => tr.onclick = () => { $('#repUser').value = tr.dataset.u; renderReport(); });
  $$('#repOut .pc-row').forEach(b => b.onclick = () => { $('#repUser').value = $('#repUser').value === b.dataset.u ? '' : b.dataset.u; renderReport(); });
  const pu = $('#pcUser'); if (pu) pu.onchange = () => { $('#repUser').value = pu.value; renderReport(); };
}
/* ========= Dakiklik grafiği: zamanında giriş-çıkış oranı ========= */
function punctuality(f, t) {
  const g = groupLogs(); const now = new Date(); const today = todayStr();
  const days = []; for (let d = f; d <= t && d <= today; d = addDays(d, 1)) { days.push(d); if (days.length > 400) break; }
  return activePeople().map(p => {
    const per = {}; let inOk = 0, inN = 0, outOk = 0, outN = 0, came = 0;
    for (const d of days) {
      const c = dayCalc(p, d, (g[p.id] || {})[d], now);
      if (!c.count || !c.isWork) continue;
      came++;
      const iOk = c.late ? 0 : 1; inOk += iOk; inN++;
      let ok = iOk, n = 1;
      if (!c.inside) { const oOk = c.out && !c.early ? 1 : 0; outOk += oOk; outN++; ok += oOk; n++; }
      per[d] = { ok, n };
    }
    const n = inN + outN;
    return { p, per, came, inOk, inN, outOk, outN, rate: n ? Math.round((inOk + outOk) * 100 / n) : null };
  });
}
function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
function punctualityCard(f, t) {
  const all = punctuality(f, t);
  const sel = $('#repUser').value;
  const scope = sel ? all.filter(x => Number(x.p.id) === Number(sel)) : all;
  const byDay = {};
  for (const x of scope) for (const [d, v] of Object.entries(x.per)) { const b = byDay[d] || (byDay[d] = { ok: 0, n: 0 }); b.ok += v.ok; b.n += v.n; }
  const ds = Object.keys(byDay).sort();
  const sum = scope.reduce((a, x) => ({ inOk: a.inOk + x.inOk, inN: a.inN + x.inN, outOk: a.outOk + x.outOk, outN: a.outN + x.outN }), { inOk: 0, inN: 0, outOk: 0, outN: 0 });
  const tot = sum.inN + sum.outN;
  const rate = tot ? Math.round((sum.inOk + sum.outOk) * 100 / tot) : null;
  const pct = (a, b) => b ? '%' + Math.round(a * 100 / b) : '–';

  const W = 640, H = 230, top = 34, bot = 196;
  const vals = ds.map(d => byDay[d].ok * 100 / byDay[d].n);
  const pts = ds.map((d, i) => [ds.length === 1 ? W / 2 : 24 + i * (W - 48) / (ds.length - 1), bot - vals[i] / 100 * (bot - top)]);
  const lastI = pts.length - 1;
  let chart = '';
  if (pts.length) {
    const path = smoothPath(pts);
    chart = `<svg class="pc-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><filter id="pcGlow" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="7"/></filter>
      <linearGradient id="pcStroke" x1="0" x2="1"><stop offset="0" stop-color="#ff6a1a" stop-opacity=".25"/><stop offset=".25" stop-color="#ff7a24"/><stop offset="1" stop-color="#ffb347"/></linearGradient></defs>
      <line x1="0" x2="${W}" y1="${top}" y2="${top}" class="pc-ref"/><line x1="0" x2="${W}" y1="${(top + bot) / 2}" y2="${(top + bot) / 2}" class="pc-ref"/>
      ${pts.map((p, i) => `<line x1="${p[0]}" x2="${p[0]}" y1="${p[1]}" y2="${H}" class="pc-stem${i === lastI ? ' on' : ''}"/>`).join('')}
      ${path ? `<path d="${path}" class="pc-halo" filter="url(#pcGlow)"/><path d="${path}" class="pc-line"/>` : ''}
    </svg>
    <div class="pc-dots">${pts.map((p, i) => `<i class="${i === lastI ? 'big' : ''}" style="left:${p[0] / W * 100}%;top:${p[1] / H * 100}%" title="${trDate(ds[i])}: %${Math.round(vals[i])}"></i>`).join('')}</div>`;
  } else chart = `<div class="pc-empty">Bu aralıkta henüz okutma yok.</div>`;

  const scopeName = sel ? (scope[0] ? esc(scope[0].p.name || 'No ' + sel) : '') : 'Tüm personel';
  const ranked = all.filter(x => x.rate !== null).sort((a, b) => b.rate - a.rate || a.p.name.localeCompare(b.p.name, 'tr'));
  const none = all.filter(x => x.rate === null);
  const opts = `<option value="">Tüm personel</option>` + activePeople().map(p => `<option value="${p.id}"${String(p.id) === sel ? ' selected' : ''}>${esc(p.name || 'No ' + p.id)}</option>`).join('');

  return `<div class="pc-grid">
    <div class="pc-card">
      <div class="pc-top"><span>${trDate(f)} – ${trDate(t)}, ${ds.length} iş günü</span><select class="pc-pill" id="pcUser">${opts}</select></div>
      <div class="pc-chart">${chart}</div>
      <div class="pc-num">
        <span class="pc-lbl">${scopeName}, zamanında giriş ve çıkış</span>
        <b>${rate === null ? '–' : '%' + rate}</b>
        <small>Girişlerin ${pct(sum.inOk, sum.inN)} zamanında, çıkışların ${pct(sum.outOk, sum.outN)} zamanında</small>
      </div>
    </div>
    <div class="pc-list card">
      <h3>Kişi bazında dakiklik</h3>
      ${ranked.map(x => `<button class="pc-row${String(x.p.id) === sel ? ' on' : ''}" data-u="${x.p.id}">
        <span class="pc-name">${esc(x.p.name || 'No ' + x.p.id)}<small>${x.came} gün, ${x.inN - x.inOk} geç giriş, ${x.outN - x.outOk} erken/eksik çıkış</small></span>
        <b class="${x.rate < 50 ? 'low' : ''}">%${x.rate}</b>
        <span class="pc-bar"><i class="${x.rate < 50 ? 'low' : ''}" style="width:${Math.max(x.rate, 2)}%"></i></span></button>`).join('')}
      ${none.length ? `<p class="muted small">Bu aralıkta okutması olmayan: ${none.map(x => esc(x.p.name || 'No ' + x.p.id)).join(', ')}</p>` : ''}
      ${!ranked.length && !none.length ? '<p class="muted">Personel yok.</p>' : ''}
    </div>
  </div>`;
}
function detailTable({ p, rows }) {
  const sh = shiftOf(p);
  return `<div class="card nopad"><div style="padding:14px 16px 4px" class="rep-head"><h3>${esc(p.name || 'No ' + p.id)}, günlük detay</h3><span class="muted small">Vardiya ${sh.start}–${sh.end}, mola ${sh.brk} dk</span></div>
  <table class="tbl"><thead><tr><th>Tarih</th><th>Giriş</th><th>Çıkış</th><th class="r">Çalışma</th><th class="r">Geç</th><th class="r hide-sm">Erken</th><th class="r">Mesai</th><th>Durum</th></tr></thead><tbody>
  ${rows.filter(r => r.status || r.count).map(r => `<tr><td>${trDate(r.date)} <span class="muted small">${DAYS[r.dow]}</span></td>
    <td>${r.in ? hm(r.in) : '–'}</td><td>${r.out ? hm(r.out) : '–'}</td><td class="r">${r.worked ? durHM(r.worked) : '–'}</td>
    <td class="r">${r.late ? dur(r.late) : '–'}</td><td class="r hide-sm">${r.early ? dur(r.early) : '–'}</td><td class="r">${r.ot ? durHM(r.ot) : '–'}</td>
    <td><span class="tag ${r.cls}">${esc(r.status)}</span>${r.count > 2 ? ` <span class="muted small">${r.count} okutma</span>` : ''}</td></tr>`).join('')}
  </tbody></table></div>`;
}
$('#repCsv').onclick = () => {
  const data = reportData(); const f = $('#repFrom').value, t = $('#repTo').value;
  const rows = [['Personel No', 'Ad Soyad', 'Bölüm', 'Gelinen gün', 'Çalışma (saat)', 'Fazla mesai (saat)', 'Geç kalma (adet)', 'Geç kalma (dk)', 'Erken çıkış (adet)', 'Erken çıkış (dk)', 'Gelmedi (gün)', 'Çıkış yok (gün)']];
  const h = m => (m / 60).toFixed(2).replace('.', ',');
  for (const { p, sum } of data) rows.push([p.id, p.name || '', p.dept || '', sum.days, h(sum.worked), h(sum.ot), sum.lateN, Math.round(sum.late), sum.earlyN, Math.round(sum.early), sum.absent, sum.missing]);
  rows.push([]); rows.push(['GÜNLÜK DETAY']);
  rows.push(['Personel No', 'Ad Soyad', 'Tarih', 'Gün', 'Giriş', 'Çıkış', 'Çalışma (saat)', 'Geç (dk)', 'Erken (dk)', 'Fazla mesai (saat)', 'Durum']);
  for (const { p, rows: rr } of data) for (const r of rr) if (r.status || r.count)
    rows.push([p.id, p.name || '', trDate(r.date), DAYS_LONG[r.dow], r.in ? hm(r.in) : '', r.out ? hm(r.out) : '', h(r.worked), Math.round(r.late), Math.round(r.early), h(r.ot), r.status]);
  csv('puantaj_' + f + '_' + t, rows);
};

/* ========= PERSONEL ========= */
async function renderPeople() {
  if (!S.settings) await ensure(todayStr().slice(0, 8) + '01', todayStr());
  const list = [...S.personnel].sort((a, b) => (a.active === false) - (b.active === false) || (a.name || '').localeCompare(b.name || '', 'tr'));
  $('#peopleTbl tbody').innerHTML = list.map(p => {
    const sh = shiftOf(p); const custom = p.shiftStart || p.shiftEnd;
    return `<tr><td>${p.id}</td><td><b>${esc(p.name || '')}</b></td><td class="hide-sm">${esc(p.dept || '')}</td>
    <td class="hide-sm">${sh.start}–${sh.end}${custom ? ' <span class="tag or">özel</span>' : ''}</td>
    <td>${p.active === false ? '<span class="tag mut">Pasif</span>' : '<span class="tag ok">Aktif</span>'}</td>
    <td class="r"><button class="btn sm" data-edit="${p.id}">Düzenle</button></td></tr>`;
  }).join('');
  $('#peopleEmpty').classList.toggle('hidden', list.length > 0);
  $$('#peopleTbl [data-edit]').forEach(b => b.onclick = () => editPerson(person(b.dataset.edit)));
  const unk = unknownIds();
  $('#unknownBox').innerHTML = unk.length ? `<div class="card" style="border-color:var(--or)"><b>Kayıtlarda görünen ama listede olmayan numaralar:</b>
    <div class="row gap wrap mt">${unk.map(u => `<button class="chip" data-new="${u}">＋ No ${u}</button>`).join('')}</div></div>` : '';
  $$('[data-new]').forEach(b => b.onclick = () => editPerson({ id: Number(b.dataset.new), active: true }, true));
}
function editPerson(p, isNew) {
  p = p || { active: true }; isNew = isNew || !person(p.id);
  const r = R();
  const days = Array.isArray(p.workDays) && p.workDays.length ? p.workDays.map(Number) : null;
  modal(`<h3>${isNew ? 'Personel ekle' : 'Personeli düzenle'}</h3>
  <div class="form">
    <div class="two"><label>Personel no (cihazdaki)<input type="number" id="pId" value="${p.id || ''}" ${isNew ? '' : 'disabled'}></label>
    <label>Durum<select id="pAct"><option value="1">Aktif</option><option value="0" ${p.active === false ? 'selected' : ''}>Pasif (işten ayrıldı)</option></select></label></div>
    <label>Ad Soyad<input id="pName" value="${esc(p.name || '')}" placeholder="Örn. Ahmet Yılmaz"></label>
    <div class="two"><label>Bölüm / görev<input id="pDept" value="${esc(p.dept || '')}"></label>
    <label>İşe giriş tarihi<input type="date" id="pStartD" value="${esc(p.startDate || '')}"></label></div>
    <details ${p.shiftStart || days ? 'open' : ''}><summary>Bu kişiye özel vardiya (boş = genel kural ${r.shiftStart}–${r.shiftEnd})</summary>
      <div class="form mt">
        <div class="two"><label>Başlangıç<input type="time" id="pS" value="${esc(p.shiftStart || '')}"></label><label>Bitiş<input type="time" id="pE" value="${esc(p.shiftEnd || '')}"></label></div>
        <label>Mola (dk)<input type="number" id="pB" value="${p.breakMin != null ? esc(p.breakMin) : ''}" placeholder="${r.breakMin}"></label>
        <label>Çalışma günleri</label>
        <div class="days" id="pDays">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}" ${(days || r.workDays).map(Number).includes(d) ? 'checked' : ''}>${DAYS[d]}</label>`).join('')}</div>
      </div>
    </details>
  </div>
  <div class="modal-actions">${!isNew ? '<button class="btn danger" id="pDel" style="margin-right:auto">Sil</button>' : ''}<button class="btn ghost" data-close>Vazgeç</button><button class="btn primary" id="pSave">Kaydet</button></div>`);
  $('#pSave').onclick = async () => {
    const id = Number($('#pId').value);
    if (!(id > 0)) return toast('Geçerli bir personel no girin', 'bad');
    if (isNew && person(id)) return toast('Bu numara zaten var', 'bad');
    const chosen = $$('#pDays input:checked').map(i => Number(i.value)).sort();
    const generic = R().workDays.map(Number).sort();
    const np = {
      id, name: $('#pName').value.trim(), dept: $('#pDept').value.trim(), active: $('#pAct').value === '1',
      startDate: $('#pStartD').value || '', shiftStart: $('#pS').value || '', shiftEnd: $('#pE').value || '',
      breakMin: $('#pB').value === '' ? null : Number($('#pB').value),
      workDays: JSON.stringify(chosen) === JSON.stringify(generic) ? null : chosen,
    };
    const list = S.personnel.filter(x => Number(x.id) !== id); list.push(np);
    try { await save({ op: 'personnel', personnel: list }); S.personnel = list; closeModal(); toast('Kaydedildi', 'ok'); render(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const del = $('#pDel');
  if (del) del.onclick = async () => {
    closeModal();
    if (!(await confirmBox('Personeli sil', `${esc(p.name || 'No ' + p.id)} listeden silinsin mi? Hareket kayıtları silinmez. İşten ayrılan için "Pasif" yapmanız önerilir.`, 'Sil', true))) return;
    const list = S.personnel.filter(x => Number(x.id) !== Number(p.id));
    try { await save({ op: 'personnel', personnel: list }); S.personnel = list; toast('Silindi', 'ok'); render(); } catch (e) { toast(e.message, 'bad'); }
  };
}
$('#addPerson').onclick = () => editPerson(null, true);
$('#pullUsers').onclick = async () => {
  try {
    const r = await runCommand('users', 'Cihazdaki kişiler');
    if (!r || !r.ok) return;
    const users = Array.isArray(r.data) ? r.data : (r.data ? [r.data] : []);
    const list = [...S.personnel]; let added = 0, named = 0;
    for (const u of users) {
      const ex = list.find(p => Number(p.id) === Number(u.id));
      if (!ex) { list.push({ id: Number(u.id), name: u.name || '', active: true }); added++; }
      else if (!ex.name && u.name) { ex.name = u.name; named++; }
    }
    if (added || named) { await save({ op: 'personnel', personnel: list }); S.personnel = list; }
    toast(`Cihazda ${users.length} kişi var. ${added} yeni eklendi${named ? ', ' + named + ' isim güncellendi' : ''}.`, 'ok', 6000);
    render();
  } catch (e) { toast(e.message, 'bad'); }
};

/* ========= AYARLAR ========= */
function renderSettings() {
  const s = S.settings, r = s.rules;
  $('#sCompany').value = s.companyName || '';
  $('#sStart').value = r.shiftStart; $('#sEnd').value = r.shiftEnd; $('#sBreak').value = r.breakMin;
  $('#sMinOt').value = r.minOvertime; $('#sLateTol').value = r.lateTol; $('#sEarlyTol').value = r.earlyTol;
  $('#sDayStart').value = r.dayStartHour; $('#sDup').value = r.dupMin; $('#sSync').value = s.syncMinutes;
  const bk = r.breaks || {};
  $('#sT1').value = bk.tea1 || '10:00'; $('#sT1e').value = bk.tea1End || '10:15'; $('#sL').value = bk.lunch || '12:30'; $('#sLe').value = bk.lunchEnd || '13:15'; $('#sT2').value = bk.tea2 || '15:30'; $('#sT2e').value = bk.tea2End || '15:45';
  $('#sDays').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}" ${r.workDays.map(Number).includes(d) ? 'checked' : ''}>${DAYS[d]}</label>`).join('');
  const b = S.bridge || {}; const st = bridgeState();
  $('#bridgeInfo').innerHTML = `
    <span>Durum</span><span><span class="tag ${st.cls}">${esc(st.text)}</span></span>
    <span>Program</span><span>${b.version ? 'sürüm ' + esc(b.version) : '–'}</span>
    <span>Son çekim</span><span>${esc(b.lastSync || '–')} ${b.lastOk === false && b.lastError ? '<br><span class="err small">' + esc(b.lastError) + '</span>' : ''}</span>
    <span>Cihazdaki kayıt</span><span>${b.deviceCount != null ? b.deviceCount : '–'}</span>`;
  const dv = s.device || {};
  $('#dIp').value = dv.ip || '192.168.2.225'; $('#dPort').value = dv.port || 5005; $('#dMachine').value = dv.machineNo || 1; $('#dPw').value = dv.password || 0;
  renderBackupInfo();
}
async function renderBackupInfo() {
  try {
    const r = await (await fetch('/api/backup')).json();
    $('#backupInfo').innerHTML = `<span>Son aylık yedek</span><span>${r.lastAt ? esc(r.lastAt.split(' ')[0].split('-').reverse().join('.')) + ' ' + esc(r.lastAt.split(' ')[1] || '') : 'Henüz alınmadı'}</span>
      <span>Yedek yeri</span><span class="small">${esc(r.lastPath || '–')}</span>
      <span>Veri klasörü</span><span class="small">${esc(r.dataDir || '')}</span>`;
  } catch { }
}
$('#saveDevice').onclick = async () => {
  const device = { ip: $('#dIp').value.trim() || '192.168.2.225', port: Number($('#dPort').value) || 5005, machineNo: Number($('#dMachine').value) || 1, password: Number($('#dPw').value) || 0 };
  const settings = { companyName: S.settings.companyName, syncMinutes: S.settings.syncMinutes, rules: S.settings.rules, device, theme: S.settings.theme };
  try { await save({ op: 'settings', settings }); S.settings.device = device; toast('Cihaz ayarları kaydedildi', 'ok'); } catch (e) { toast(e.message, 'bad'); }
};
$('#saveSettings').onclick = async () => {
  const rules = Object.assign({}, R(), {
    shiftStart: $('#sStart').value || '08:00', shiftEnd: $('#sEnd').value || '18:00',
    breakMin: Number($('#sBreak').value) || 0, minOvertime: Number($('#sMinOt').value) || 0,
    lateTol: Number($('#sLateTol').value) || 0, earlyTol: Number($('#sEarlyTol').value) || 0,
    dayStartHour: Number($('#sDayStart').value) || 0, dupMin: Number($('#sDup').value) || 0,
    workDays: $$('#sDays input:checked').map(i => Number(i.value)),
    breaks: { tea1: $('#sT1').value || '10:00', tea1End: $('#sT1e').value || '10:15', lunch: $('#sL').value || '12:30', lunchEnd: $('#sLe').value || '13:15', tea2: $('#sT2').value || '15:30', tea2End: $('#sT2e').value || '15:45' },
  });
  const settings = { companyName: $('#sCompany').value.trim(), syncMinutes: Number($('#sSync').value) || 5, rules, device: S.settings.device, theme: S.settings.theme };
  try { await save({ op: 'settings', settings }); S.settings = Object.assign(S.settings, settings); renderHeader(); toast('Ayarlar kaydedildi', 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
};
$$('[data-cmd]').forEach(b => b.onclick = async () => {
  const type = b.dataset.cmd;
  if (type === 'clear' && !(await confirmBox('Cihaz hafızasını temizle', 'Önce tüm kayıtlar programa çekilir, sonra cihazın hafızası boşaltılır. Bu işlem geri alınamaz. Eski impro programı da bu kayıtları artık cihazdan alamaz.', 'Temizle', true))) return;
  if (type === 'time' && !(await confirmBox('Cihaz saatini düzelt', 'Cihazın saati, bilgisayarın saatine eşitlenecek.', 'Düzelt'))) return;
  b.disabled = true;
  try {
    const labels = { test: 'Bağlantı testi', time: 'Saat ayarı', reimport: 'Eski kayıt aktarımı', clear: 'Hafıza temizleme' };
    const r = await runCommand(type, labels[type]);
    if (r && r.ok) {
      if (type === 'test') modal(`<h3>Bağlantı başarılı ✓</h3><div class="kv"><span>Cihaz saati</span><span>${esc(r.data.deviceTime)}</span><span>Bilgisayar saati</span><span>${esc(r.data.pcTime)}</span></div><div class="modal-actions"><button class="btn primary" data-close>Tamam</button></div>`);
      if (type === 'time') toast('Cihaz saati düzeltildi. Önceki: ' + (r.data.before || '?'), 'ok', 6000);
      if (type === 'reimport') toast(`${r.data.total} eski kayıt bulundu, ${r.data.added} tanesi yeni eklendi.`, 'ok', 6000);
      await ensure(S.range.from, S.range.to, true);
    }
    renderSettings();
  } catch (e) { toast(e.message, 'bad'); }
  b.disabled = false;
});
/* ========= Giriş ========= */
let setupMode = false;
function showLogin(needSetup) {
  setupMode = !!needSetup;
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
  $('#loginHint').textContent = setupMode ? 'İlk kurulum: panel için bir şifre belirleyin' : 'Panel şifresini girin';
  $('#loginPw2').classList.toggle('hidden', !setupMode);
  $('#loginBtn').textContent = setupMode ? 'Şifreyi belirle ve başla' : 'Giriş';
  $('#loginPw').focus();
}
$('#loginForm').onsubmit = async e => {
  e.preventDefault(); $('#loginErr').textContent = '';
  const pw = $('#loginPw').value;
  if (setupMode && pw !== $('#loginPw2').value) { $('#loginErr').textContent = 'Şifreler aynı değil.'; return; }
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Giriş başarısız');
    TOKEN = j.token; localStorage.setItem('pdks_token', TOKEN);
    $('#loginPw').value = $('#loginPw2').value = '';
    start(j.created ? 'settings' : null);
  } catch (err) { $('#loginErr').textContent = err.message; }
};

/* ========= Başlat ========= */
const DESKTOP = !!(window.chrome && window.chrome.webview);
async function start(tab) {
  const t = todayStr();
  let err = null;
  for (let i = 0; i < (DESKTOP ? 6 : 1); i++) {
    try { await load(addDays(t.slice(0, 8) + '01', -1), addDays(t, 1)); err = null; break; }
    catch (e) { err = e; if (e.message === 'Oturum gerekli') return; await new Promise(r => setTimeout(r, 800 + i * 700)); }
  }
  if (err) {
    if (DESKTOP) { showStartError(err.message); return; }
    $('#loginErr').textContent = err.message; showLogin(false); return;
  }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  const h = (location.hash || '').slice(1);
  go(tab || (['today', 'logs', 'report', 'people', 'settings'].includes(h) ? h : 'today'));
}
// Masaüstü programında şifre yok: yükleme olmazsa şifre yerine hata ve yeniden deneme gösterilir
function showStartError(msg) {
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
  $('#loginForm').classList.add('hidden');
  $('#loginHint').textContent = 'Veriler yüklenemedi. Program kendi veri sunucusuna ulaşamadı.';
  $('#loginErr').innerHTML = esc(msg) + '<br><button class="btn primary wide" id="startRetry" style="margin-top:14px">Tekrar dene</button>';
  $('#startRetry').onclick = () => { $('#loginErr').textContent = 'Yükleniyor…'; start(); };
}
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== S.tab && $('#tab-' + h)) go(h); });
// Bugün ekranını dakikada bir tazele
setInterval(async () => {
  if (document.hidden || !S.settings || $('#app').classList.contains('hidden')) return;
  try { await load(S.range.from, S.range.to); if (S.tab === 'today') renderToday(); else if (S.tab === 'settings') renderSettings(); } catch { }
}, 180000);
start();

/* ========= AYLIK DEVAM RAPORU (PDF) ========= */
// Okutma sırası: 1 mesai girişi, 2 çay molası başl., 3 çay molası bitiş, 4 öğle arası başl.,
// 5 öğle arası bitiş, 6 çay molası başl., 7 çay molası bitiş, 8 mesai çıkışı
const SLOTS = ['Mesai<br>Giriş', '1. Çay<br>Başlangıç', '1. Çay<br>Bitiş', 'Öğle<br>Başlangıç', 'Öğle<br>Bitiş', '2. Çay<br>Başlangıç', '2. Çay<br>Bitiş', 'Mesai<br>Çıkış'];
// Mola saatleri (Ayarlar'dan değişir). Eksik okutmalı günlerde okutmalar en yakın saate yerleştirilir.
function slotTimes(p) {
  const r = R(), sh = shiftOf(p), b = r.breaks || {};
  return [sh.start, b.tea1 || '10:00', b.tea1End || '10:15', b.lunch || '12:30', b.lunchEnd || '13:15', b.tea2 || '15:30', b.tea2End || '15:45', sh.end].map(toMin);
}
function slotDay(punches, dayOver, p, d) {
  const t = punches.map(x => x.t);
  const s = new Array(8).fill(null);
  if (!t.length) return { s, extra: 0, net: 0, brk: 0 };
  if (t.length >= 8) { for (let i = 0; i < 7; i++) s[i] = t[i]; s[7] = t[t.length - 1]; }
  else if (t.length === 1 || !dayOver) { t.forEach((x, i) => { s[i] = x; }); }
  else {
    // İlk okutma giriş, son okutma çıkış; aradakiler sırası bozulmadan en yakın mola saatine
    s[0] = t[0]; s[7] = t[t.length - 1];
    const mid = t.slice(1, -1);
    if (mid.length) {
      const exp = slotTimes(p).slice(1, 7); const base = new Date(d + 'T00:00:00').getTime();
      const mins = mid.map(x => (parseT(x).getTime() - base) / 60000);
      const n = mins.length, K = 6, INF = 1e12;
      const dp = Array.from({ length: n + 1 }, () => new Array(K + 1).fill(INF)); const ch = Array.from({ length: n + 1 }, () => new Array(K + 1).fill(0));
      for (let j = 0; j <= K; j++) dp[0][j] = 0;
      for (let i = 1; i <= n; i++) for (let j = i; j <= K; j++) {
        const a = dp[i][j - 1], b2 = dp[i - 1][j - 1] + Math.abs(mins[i - 1] - exp[j - 1]);
        if (b2 <= a) { dp[i][j] = b2; ch[i][j] = 1; } else { dp[i][j] = a; ch[i][j] = 0; }
      }
      let i = n, j = K;
      while (i > 0) { if (ch[i][j]) { s[j] = mid[i - 1]; i--; } j--; }
    }
  }
  const m = x => parseT(x).getTime() / 60000;
  let brk = 0;
  for (const [a, b] of [[1, 2], [3, 4], [5, 6]]) if (s[a] && s[b]) brk += m(s[b]) - m(s[a]);
  const net = s[0] && s[7] ? Math.max(0, m(s[7]) - m(s[0]) - brk) : 0;
  return { s, extra: Math.max(0, t.length - 8), net, brk };
}
function monthBounds() {
  let m = $('#repMonth').value || ($('#repFrom').value || todayStr()).slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  return { m, y, mo, from: m + '-01', to: ymd(new Date(y, mo, 0)) };
}
function personReport(p, from, to, g, now) {
  const rows = []; const today = todayStr();
  const sum = { workDays: 0, came: 0, absent: [], holidayWork: 0, net: 0, brk: 0, lateN: 0, late: 0, missing: 0, inSum: 0, inN: 0 };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const punches = (g[p.id] || {})[d] || [];
    const c = dayCalc(p, d, punches, now);
    const sl = slotDay(punches, d < today, p, d);
    const counted = d <= today && !(p.startDate && d < p.startDate) && !(S.firstLog == null || d < S.firstLog);
    if (c.isWork && counted) sum.workDays++;
    if (punches.length) {
      sum.came++; if (!c.isWork) sum.holidayWork++;
      sum.net += sl.net; sum.brk += sl.brk;
      const im = parseT(punches[0].t); sum.inSum += im.getHours() * 60 + im.getMinutes(); sum.inN++;
      if (c.late) { sum.lateN++; sum.late += c.late; }
      if (punches.length > 1 && punches.length < 8 && d < today) sum.missing++;
    }
    if (c.absent) sum.absent.push(d);
    rows.push({ d, c, sl, n: punches.length });
  }
  sum.rate = sum.workDays ? Math.round(100 * (sum.workDays - sum.absent.length) / sum.workDays) : 0;
  return { rows, sum };
}
function reportPage(p, mon, rep) {
  const { rows, sum } = rep; const sh = shiftOf(p);
  const avgIn = sum.inN ? Math.round(sum.inSum / sum.inN) : null;
  const co = esc(S.settings.companyName || '');
  const trs = rows.map(({ d, c, sl, n }) => {
    const cls = c.absent ? 'abs' : !c.isWork ? 'hol' : '';
    let st = n ? '' : esc(c.status || '');
    if (n) {
      const parts = [];
      if (c.late) parts.push(dur(c.late) + ' geç');
      if (n < 8 && n > 1 && d < todayStr()) parts.push('Eksik ' + n + '/8');
      if (n === 1 && d < todayStr()) parts.push('Çıkış yok');
      if (sl.extra) parts.push('+' + sl.extra + ' fazla');
      if (!c.isWork) parts.push('Tatil');
      if (c.inside) parts.push('İçeride');
      st = parts.join(', ') || 'Tam';
    }
    return `<tr class="${cls}"><td>${trDate(d).slice(0, 5)}</td><td>${DAYS[c.dow]}</td>${sl.s.map(x => `<td class="t">${x ? hm(x) : ''}</td>`).join('')}<td class="t mola">${sl.brk ? durHM(sl.brk) : ''}</td><td class="t b net">${sl.net ? durHM(sl.net) : ''}</td><td class="st">${st}</td></tr>`;
  }).join('');
  return `<section class="page p">
  <header><div class="hl"><img class="logo" src="${location.origin}/logo.jpg" alt=""><div><h1>Aylık Personel Devam Raporu</h1><div class="mon">${MONTHS[mon.mo - 1]} ${mon.y}</div></div></div>
    <div class="who"><b>${esc(p.name || 'No ' + p.id)}</b><span>Personel no: ${p.id}${p.dept ? ' · ' + esc(p.dept) : ''}</span><span>Vardiya: ${sh.start} – ${sh.end}</span></div></header>
  <div class="boxes">
    <div><b>${sum.workDays}</b><span>İş günü</span></div>
    <div><b>${sum.came}</b><span>Geldiği gün</span></div>
    <div class="r"><b>${sum.absent.length}</b><span>Gelmediği gün</span></div>
    <div><b>%${sum.rate}</b><span>Devamlılık</span></div>
    <div><b>${durHM(sum.net)}</b><span>Toplam net çalışma</span></div>
    <div><b>${durHM(sum.brk)}</b><span>Toplam mola</span></div>
    <div><b>${sum.lateN}</b><span>Geç kalma${sum.late ? ' (' + dur(sum.late) + ')' : ''}</span></div>
    <div><b>${avgIn != null ? pad(Math.floor(avgIn / 60)) + ':' + pad(avgIn % 60) : '–'}</b><span>Ort. giriş saati</span></div>
  </div>
  <div class="tw"><table class="days"><thead><tr><th>Tarih</th><th>Gün</th>${SLOTS.map(x => `<th>${x}</th>`).join('')}<th class="mola">Mola</th><th class="net">Net<br>çalışma</th><th>Açıklama</th></tr></thead><tbody>${trs}</tbody></table></div>
  <div class="foot">
    <div>${sum.absent.length ? '<b>Gelmediği günler:</b> ' + sum.absent.map(d => trDate(d).slice(0, 5)).join(', ') : '<b>Gelmediği gün yok.</b>'}${sum.holidayWork ? ' &nbsp;·&nbsp; <b>Tatil günü çalışma:</b> ' + sum.holidayWork + ' gün' : ''}${sum.missing ? ' &nbsp;·&nbsp; <b>Eksik okutmalı gün:</b> ' + sum.missing : ''}</div>
    <div class="note">Okutma sırası: 1 mesai girişi · 2–3 çay molası · 4–5 öğle arası · 6–7 çay molası · son okutma mesai çıkışı. Net çalışma = çıkış − giriş − molalar. "Eksik 2/8": o gün 8 okutmadan 2'si yapılmış.</div>
    <div class="decl">Yukarıda yer alan ${MONTHS[mon.mo - 1]} ${mon.y} ayına ait giriş-çıkış saatlerimin ve devam bilgilerimin doğru olduğunu beyan ederim.</div>
    <div class="sign">${[['PERSONEL', esc(p.name || ''), 'Yukarıdaki notu kendi el yazımla yazdım; imzam nota aittir.'], ['YETKİLİ', '', 'Yukarıdaki notu kendi el yazımla yazdım; imzam nota aittir.']].map(([t, n, dec]) => `<div>
      <div class="sh"><b>${t}</b><span>Tarih: ....../....../${mon.y}</span></div>
      <span>Adı Soyadı: ${n || '...................................................'}</span>
      <div class="notebox"><span class="nl">Not (el yazısıyla; not yoksa satırları çizerek kapatınız):</span><i></i><i></i></div>
      <div class="sg"><span class="dec">${dec}</span><span class="line">İmza</span></div>
    </div>`).join('')}</div>
    <div class="printed">Rapor tarihi: ${trDate(todayStr())} ${pad(new Date().getHours())}:${pad(new Date().getMinutes())}</div>
  </div></section>`;
}
function summaryPage(mon, reps) {
  return `<section class="page"><header><div class="hl"><img class="logo" src="${location.origin}/logo.jpg" alt=""><div><h1>Aylık Devam Özeti</h1><div class="mon">${MONTHS[mon.mo - 1]} ${mon.y}</div></div></div></header>
  <table class="sum"><thead><tr><th>No</th><th>Ad Soyad</th><th>İş günü</th><th>Geldiği gün</th><th>Gelmediği gün</th><th>Devamlılık</th><th>Net çalışma</th><th>Geç kalma</th></tr></thead><tbody>
  ${reps.map(({ p, rep: { sum } }) => `<tr><td>${p.id}</td><td style="text-align:left"><b>${esc(p.name || '')}</b></td><td>${sum.workDays}</td><td>${sum.came}</td><td>${sum.absent.length}</td><td>%${sum.rate}</td><td>${durHM(sum.net)}</td><td>${sum.lateN}</td></tr>`).join('')}
  </tbody></table></section>`;
}
const REPORT_CSS = `table.days th.mola,table.days td.mola{border-left:2.2px solid #0e1628}
table.days th.mola{background:#c2570c;border-color:#c2570c #9a4508 #c2570c #0e1628}
table.days th.net{background:#15803d;border-color:#15803d}
table.days td.mola{background:#fff3e6;color:#9a4508;font-weight:600}
table.days td.net{background:#e7f5ec;color:#0f5f2c;font-weight:800;font-size:1.06em;border-right:2.2px solid #0e1628}
table.days th.net{border-right:2.2px solid #0e1628}
table.days tr.abs td.mola,table.days tr.abs td.net{background:#fde4e4}
`+`@page{size:A4 portrait;margin:8mm 8mm 8mm 22mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;font:9.2pt/1.2 "Segoe UI",Arial,sans-serif;color:#111;background:#e9ecf1}
.bar{position:sticky;top:0;background:#0e1628;color:#fff;padding:10px 16px;display:flex;gap:10px;align-items:center;z-index:2}.bar button{background:#ff9a3c;border:0;border-radius:8px;padding:9px 16px;font-weight:700;cursor:pointer}.bar span{opacity:.8}
.page{width:194mm;min-height:279mm;margin:10px auto;background:#fff;padding:7mm 7mm 7mm 21mm;width:210mm;box-shadow:0 2px 10px rgba(0,0,0,.15);page-break-after:always;break-after:page}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2.5px solid #ff9a3c;padding-bottom:6px;margin-bottom:8px}.co{font-weight:700;color:#555;font-size:9pt}.hl{display:flex;align-items:center;gap:4mm}.logo{height:14mm;display:block;border-right:1px solid #ddd;padding-right:4mm}h1{font-size:13.5pt!important}h1{margin:2px 0 0;font-size:15pt}.mon{font-size:11pt;color:#c25e00;font-weight:700}
.who{text-align:right;display:flex;flex-direction:column}.who b{font-size:13pt}.who span{color:#444}
.boxes{display:grid;grid-template-columns:repeat(8,1fr);gap:4px;margin-bottom:6px}.boxes div{border:1px solid #ccd;border-radius:5px;padding:3px 4px;text-align:center}.boxes b{display:block;font-size:12.5pt}.boxes span{font-size:7.2pt;color:#555}.boxes .r b{color:#c0262d}
table{width:100%;border-collapse:collapse}th{background:#0e1628;color:#fff;font-weight:600;font-size:7.4pt;padding:3px 2px;border:1px solid #0e1628;line-height:1.15}td{border:1px solid #c9ced8;padding:0 3px;text-align:center;white-space:nowrap}td.t{font-variant-numeric:tabular-nums}td.b{font-weight:700}td.st{text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:36mm;font-size:7.6pt;color:#333}
tr.abs td{background:#fde4e4}tr.abs td.st{color:#b00;font-weight:700}tr.hol td{background:#9aa3b2!important;color:#fff;font-weight:600}tr.hol td.st{color:#fff}tbody tr:nth-child(even):not(.abs):not(.hol) td{background:#fafbfc}
.foot{margin-top:5px;font-size:8pt;break-inside:avoid}.note{color:#666;font-size:7.2pt;margin-top:4px}.decl{margin-top:5px;font-size:8.4pt;font-style:italic}.sign{display:flex;justify-content:space-between;margin-top:5px;gap:10px}.sign>div{flex:1;border:1px solid #9aa;border-radius:5px;padding:4px 8px;display:flex;flex-direction:column;gap:3px;font-size:8.4pt}.sign b{font-size:9pt}.sign .sh{display:flex;justify-content:space-between}.notebox{border:1px dashed #9aa;border-bottom:0;border-radius:4px 4px 0 0;padding:2px 5px 0;margin-top:2px}.notebox .nl{font-size:6.8pt;color:#666}.notebox i{display:block;height:4.6mm;border-bottom:1px dotted #999}.sg{display:flex;align-items:flex-end;gap:6px;border:1px dashed #9aa;border-top:0;border-radius:0 0 4px 4px;padding:0 5px 3px;margin-top:-3px}.sg .dec{flex:1;font-size:6.6pt;color:#555;font-style:italic}.sg .line{flex:0 0 40%;margin-top:7mm;border-top:1px solid #555;padding-top:1px;text-align:center;color:#555}.printed{margin-top:3px;text-align:right;color:#888;font-size:7pt}
table.sum td,table.sum th{font-size:9pt;padding:5px}
.page.p{display:flex;flex-direction:column;height:279mm}.tw{flex:1;display:flex;min-height:0}.tw table{height:100%}@media print{body{background:#fff}.bar{display:none}.page{margin:0;box-shadow:none;width:auto;min-height:0;padding:0}.page.p{height:280mm;overflow:hidden}}`;
// Açılır pencere yerine sayfa içinde tam ekran önizleme (tarayıcı engellemesin diye)
const MAC_HOST = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.host);
// Mac'te yazdırma penceresini ana program açar (WebKit iframe içinden yazdırmayı desteklemez)
function printFrame(f, title) {
  if (MAC_HOST) { window.webkit.messageHandlers.host.postMessage({ type: 'print', title: title || document.title, html: '<!DOCTYPE html>' + f.contentWindow.document.documentElement.outerHTML }); return; }
  f.contentWindow.focus(); f.contentWindow.print();
}
function showReport(title, html) {
  let ov = document.getElementById('repOverlay');
  if (!ov) {
    ov = document.createElement('div'); ov.id = 'repOverlay';
    ov.style.cssText = 'position:fixed;inset:0;z-index:100;background:#0b1220;display:flex;flex-direction:column';
    ov.innerHTML = '<div style="display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid #243352;flex-wrap:wrap"><button class="btn primary" id="repOvPrint">📄 PDF olarak kaydet / Yazdır</button><button class="btn ghost" id="repOvClose">✕ Kapat</button><span class="muted small">Yazdır penceresinde hedef olarak "PDF olarak kaydet"i seçin.</span></div><iframe id="repOvFrame" style="flex:1;border:0;background:#e9ecf1;width:100%"></iframe>';
    document.body.appendChild(ov);
    ov.querySelector('#repOvClose').onclick = () => { ov.style.display = 'none'; document.title = (S.settings.companyName || 'Özkaya') + ' personel takip'; };
    ov.querySelector('#repOvPrint').onclick = () => printFrame(ov.querySelector('#repOvFrame'));
  }
  ov.style.display = 'flex';
  const f = ov.querySelector('#repOvFrame');
  const doc = f.contentWindow.document;
  doc.open(); doc.write(html); doc.close();
  document.title = title; // PDF dosya adı olarak önerilir
  const imgs = [...doc.images];
  Promise.all(imgs.map(im => im.complete ? 1 : new Promise(r => { im.onload = im.onerror = r; })))
    .then(() => setTimeout(() => { try { printFrame(f, title); } catch (e) { } }, 300));
}
$('#repPdf').onclick = async () => {
  const b = $('#repPdf'); b.disabled = true;
  try {
    const mon = monthBounds();
    await ensure(addDays(mon.from, -1), addDays(mon.to, 1));
    const g = groupLogs(); const now = new Date();
    const u = $('#repUser').value;
    const people = u ? S.personnel.filter(p => Number(p.id) === Number(u)) : activePeople();
    if (!people.length) { b.disabled = false; return toast('Raporlanacak personel yok', 'bad'); }
    const reps = people.map(p => ({ p, rep: personReport(p, mon.from, mon.to, g, now) }));
    const title = `Devam Raporu ${MONTHS[mon.mo - 1]} ${mon.y}${u ? ' - ' + (people[0].name || people[0].id) : ''}`;
    const body = reps.map(({ p, rep }) => reportPage(p, mon, rep)).join('') + (people.length > 1 ? summaryPage(mon, reps) : '');
    showReport(title, `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${REPORT_CSS}.bar{display:none}</style></head><body>${body}</body></html>`);
  } catch (e) { toast(e.message, 'bad'); }
  b.disabled = false;
};

/* ========= İsim işlemleri ========= */
const trUpper = x => String(x || '').toLocaleUpperCase('tr-TR');
// Cihaz ekranı için Türkçe harfleri sadeleştir (cihaz bazı harfleri göstermeyebilir)
const asciiUpper = x => trUpper(x).replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C').replace(/[^A-Z0-9 .\-]/g, '');
$('#upperNames').onclick = async () => {
  if (!(await confirmBox('İsimleri büyük harf yap', 'Tüm personel isimleri BÜYÜK HARF yapılacak (ör. "Sezen Özdemir" → "SEZEN ÖZDEMİR").', 'Yap'))) return;
  const list = S.personnel.map(p => Object.assign({}, p, { name: trUpper(p.name) }));
  try { await save({ op: 'personnel', personnel: list }); S.personnel = list; toast('İsimler büyük harf yapıldı', 'ok'); render(); } catch (e) { toast(e.message, 'bad'); }
};
$('#pushNames').onclick = async () => {
  const people = S.personnel.filter(p => p.name);
  if (!people.length) return toast('İsmi olan personel yok', 'bad');
  const data = people.map(p => ({ id: Number(p.id), name: asciiUpper(p.name) }));
  if (!(await confirmBox('İsimleri cihaza yaz', `${data.length} kişinin ismi cihazdaki kayıtlarının üzerine yazılacak. Cihaz ekranında Türkçe harfler sorun çıkarmasın diye sade büyük harf gönderilir:<br><br>${data.map(x => x.id + ' → <b>' + esc(x.name) + '</b>').join('<br>')}<br><br>Parmak izleri ve kayıtlar etkilenmez.`, 'Cihaza yaz'))) return;
  try {
    const r = await runCommand('setnames', 'İsimleri cihaza yazma', data);
    if (r && r.ok) toast(`${r.data.ok} isim cihaza yazıldı${r.data.fail ? ', ' + r.data.fail + ' tanesi yazılamadı' : ''}`, r.data.fail ? 'bad' : 'ok', 7000);
  } catch (e) { toast(e.message, 'bad'); }
};

/* ========= Hareketleri silme ========= */
$('#clrLogs').onclick = async () => {
  const from = $('#clrFrom').value, to = $('#clrTo').value;
  if (!from || !to || from > to) return toast('Geçerli bir tarih aralığı seçin', 'bad');
  try {
    await ensure(addDays(from, -1), addDays(to, 1));
    const n = S.logs.filter(l => l.t.slice(0, 10) >= from && l.t.slice(0, 10) <= to).length;
    if (!n) return toast('Bu aralıkta silinecek hareket yok', 'bad');
    if (!(await confirmBox('Hareketleri kalıcı olarak sil', `<b>${trDate(from)} – ${trDate(to)}</b> arasındaki <b>${n} hareket</b> programdan silinecek. Puantaj ve raporlardan da kalkar. <b>Bu işlem geri alınamaz.</b>`, 'Kalıcı olarak sil', true))) return;
    const r = await save({ op: 'clearLogs', from, to });
    S.logs = S.logs.filter(l => !(l.t.slice(0, 10) >= from && l.t.slice(0, 10) <= to));
    S.firstLog = undefined; await load(S.range.from, S.range.to);
    toast(r.deleted + ' hareket silindi', 'ok', 6000);
  } catch (e) { toast(e.message, 'bad'); }
};

/* ========= Yedekleme (ana program ile) ========= */
const host = window.chrome && window.chrome.webview;
let hostWait = null;
if (host) host.addEventListener('message', e => { const m = e.data; if (hostWait && m && m.type === hostWait.type) { const w = hostWait; hostWait = null; w.res(m); } });
function hostCall(type, extra) {
  return new Promise(res => {
    if (!host) return res({ ok: false, error: 'Bu işlem sadece masaüstü programında yapılabilir.' });
    hostWait = { type, res }; host.postMessage(Object.assign({ type }, extra || {}));
  });
}
async function doBackup(kind) {
  const r = await hostCall('backup', { kind: kind || 'month' });
  if (r.ok) toast('Yedek kaydedildi: ' + r.path, 'ok', 7000);
  else if (!r.cancel) toast('Yedek alınamadı: ' + (r.error || ''), 'bad', 8000);
  return r;
}
$('#bkSave').onclick = async () => { await doBackup('month'); renderBackupInfo(); };
$('#bkRestore').onclick = async () => {
  if (!(await confirmBox('Yedekten geri yükle', 'Seçeceğiniz yedekteki hareketler programdakilerle birleştirilir (hiçbir kayıt silinmez); ayarlar ve personel listesi yedektekiyle değiştirilir. Şu anki veriler önce otomatik yedeğe alınır.', 'Yedek dosyasını seç', true))) return;
  const r = await hostCall('restore');
  if (r.ok) { toast('Yedek geri yüklendi', 'ok', 6000); S.firstLog = undefined; await load(S.range.from, S.range.to); render(); }
  else if (!r.cancel) toast('Geri yüklenemedi: ' + (r.error || ''), 'bad', 8000);
};
$('#bkOpen').onclick = () => { if (host) host.postMessage({ type: 'openData' }); };

// Aylık zorunlu yedek: alınmadan program kullanılamaz
let gateKind = 'month';
async function checkBackupGate() {
  try {
    const r = await (await fetch('/api/backup')).json();
    if (!r.needed && !r.yearEndNeeded) { $('#bkGate').classList.add('hidden'); return; }
    gateKind = r.yearEndNeeded ? 'year' : 'month';
    if (r.yearEndNeeded) {
      $('#bkGateTitle').textContent = r.closingYear + ' dönemi kapanışı';
      $('#bkGateText').innerHTML = `${r.closingYear} yılı tamamlandı. Yeni döneme (${new Date().getFullYear()}) geçmeden önce <b>${r.closingYear} yılının yıllık yedeğini</b> USB belleğe veya başka bir diske kaydedin.<br><br>Kayıtlar silinmez: ${r.closingYear} dönemi sol menüdeki "Dönem" seçiminden her zaman görüntülenebilir ve raporlanabilir, sadece değiştirilemez.`;
      $('#bkGateBtn').textContent = r.closingYear + ' yıllık yedeğini kaydet ve yeni döneme geç';
    } else {
      $('#bkGateTitle').textContent = 'Aylık yedek zamanı';
      $('#bkGateText').innerHTML = 'Yeni ay başladı. Devam etmeden önce kayıtların yedeğini <b>USB belleğe veya başka bir diske</b> kaydedin. Kayıtlar silinmez, sadece bir kopyası alınır.';
      $('#bkGateBtn').textContent = 'Yedeği kaydet';
    }
    $('#bkGateLast').textContent = r.lastAt ? 'Son yedek: ' + r.lastAt.split(' ')[0].split('-').reverse().join('.') : '';
    $('#bkGate').classList.remove('hidden');
  } catch { }
}
$('#bkGateBtn').onclick = async () => {
  $('#bkGateErr').textContent = '';
  const r = await doBackup(gateKind);
  if (r.ok) {
    $('#bkGate').classList.add('hidden'); renderBackupInfo();
    if (r.closed) { toast(r.closed + ' dönemi kapatıldı, ' + new Date().getFullYear() + ' dönemi açıldı.', 'ok', 8000); S.period = null; await load(S.range.from, S.range.to); render(); }
  }
  else if (r.cancel) $('#bkGateErr').textContent = 'Yedek kaydedilmeden devam edilemez.';
  else $('#bkGateErr').textContent = r.error || 'Yedek alınamadı.';
};
checkBackupGate();
setInterval(checkBackupGate, 30 * 60 * 1000);

/* ========= Güncelleme ========= */
async function checkUpdate() {
  try {
    const r = await (await fetch('/api/update')).json();
    if (r.available) { $('#updText').textContent = `Yeni sürüm hazır (${r.latest}). Şu an ${r.current} kullanıyorsunuz.`; $('#updBox').classList.remove('hidden'); }
    else $('#updBox').classList.add('hidden');
  } catch { }
}
$('#updBtn').onclick = async () => {
  const b = $('#updBtn'); b.disabled = true; b.textContent = 'İndiriliyor…';
  const r = await hostCall('update');
  if (r.ok) { b.textContent = 'Kuruluyor, program yeniden açılacak…'; }
  else { toast('Güncellenemedi: ' + (r.error || ''), 'bad', 8000); b.disabled = false; b.textContent = 'Şimdi güncelle'; }
};
setTimeout(checkUpdate, 4000);
setInterval(checkUpdate, 30 * 60 * 1000);

/* ========= Görünüm: açık / koyu ========= */
function applyMode(m) {
  m = m === 'koyu' ? 'koyu' : 'acik';
  if (m === 'koyu') document.documentElement.dataset.theme = 'koyu'; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('pdks_mode', m); } catch (e) { }
  const cap = m === 'koyu' ? '#0a0807' : '#ffffff';
  if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage({ type: 'theme', caption: cap, dark: m === 'koyu' });
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = m === 'koyu' ? '#0a0807' : '#fbf7f3';
  $$('#modeSwitch [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
}
$$('#modeSwitch [data-mode]').forEach(b => b.onclick = async () => {
  const m = b.dataset.mode; applyMode(m);
  if (S.settings) {
    S.settings.theme = m;
    try { await save({ op: 'settings', settings: { companyName: S.settings.companyName, syncMinutes: S.settings.syncMinutes, rules: S.settings.rules, device: S.settings.device, theme: m } }); } catch (e) { }
  }
});
applyMode((() => { try { return localStorage.getItem('pdks_mode'); } catch (e) { return null; } })());

/* ========= Dönemler (yıllar) ========= */
function isClosedYear(y) { return (S.closedPeriods || []).map(Number).includes(Number(y)); }
function renderPeriods() {
  const sel = $('#periodSel'); if (!sel) return;
  const list = [...new Set([...(S.periods || []), S.openPeriod].filter(Boolean))].sort((a, b) => b - a);
  sel.innerHTML = list.map(y => `<option value="${y}">${y}${isClosedYear(y) ? ' (kapalı)' : y == S.openPeriod ? ' (açık)' : ''}</option>`).join('');
  sel.value = String(S.period || S.openPeriod);
  const closed = isClosedYear(S.period);
  $('#periodNote').classList.toggle('hidden', !closed);
  document.body.classList.toggle('readonly', closed);
}
$('#periodSel').onchange = () => {
  const y = Number($('#periodSel').value); S.period = y;
  const t = todayStr();
  S.day = String(y) === t.slice(0, 4) ? t : y + '-12-31';
  $('#logFrom').value = ''; $('#logTo').value = '';
  if (String(y) === t.slice(0, 4)) { $('#repMonth').value = t.slice(0, 7); } else { $('#repMonth').value = y + '-12'; }
  $('#repFrom').value = ''; 
  if ($('#repMonth').value) { const [yy, mo] = $('#repMonth').value.split('-').map(Number); $('#repFrom').value = $('#repMonth').value + '-01'; const last = ymd(new Date(yy, mo, 0)); $('#repTo').value = last > t ? t : last; }
  renderPeriods(); render();
};
