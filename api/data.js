// Panel verisi: ayarlar, personel, hareketler (tarih aralığı), köprü durumu
const L = require('./_lib');

const DEFAULT_SETTINGS = {
  companyName: '',
  syncMinutes: 5,
  rules: {
    shiftStart: '08:00', shiftEnd: '18:00', breakMin: 60, lateTol: 5, earlyTol: 5,
    workDays: [1, 2, 3, 4, 5, 6], dayStartHour: 5, dupMin: 2, minOvertime: 15,
  },
};

module.exports = L.wrap(async (req, res) => {
  const a = await L.auth(req);
  if (!a.ok) return L.send(res, 401, { error: 'login', needSetup: !!a.needSetup });

  const q = req.query || {};
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // Türkiye saati
  const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from || '') ? q.from : today.slice(0, 8) + '01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') ? q.to : today;

  // Gece vardiyası için bir gün öncesini de getir
  const fromD = new Date(from + 'T00:00:00Z'); fromD.setUTCDate(fromD.getUTCDate() - 1);
  const fromX = fromD.toISOString().slice(0, 10);
  const toD = new Date(to + 'T00:00:00Z'); toD.setUTCDate(toD.getUTCDate() + 1);
  const toX = toD.toISOString().slice(0, 10);

  const ms = L.months(fromX.slice(0, 7), toX.slice(0, 7));
  const cmds = [
    ['GET', L.P + 'settings'], ['GET', L.P + 'personnel'], ['GET', L.P + 'bridge'], ['GET', L.P + 'bridgekey'],
    ['LRANGE', L.P + 'cmd', '0', '-1'],
    ...ms.map(m => ['HGETALL', L.P + 'l:' + m]),
  ];
  const r = await L.pipeline(cmds);
  const parse = (v, d) => { try { return v == null ? d : JSON.parse(v); } catch { return d; } };

  const settings = Object.assign({}, DEFAULT_SETTINGS, parse(r[0], {}));
  settings.rules = Object.assign({}, DEFAULT_SETTINGS.rules, settings.rules || {});

  const logs = [];
  for (let i = 5; i < r.length; i++) {
    const h = r[i] || [];
    for (let k = 0; k < h.length; k += 2) {
      const [u, t] = h[k].split('|');
      if (t < fromX || t >= toX + ' ') continue;
      const v = parse(h[k + 1], {});
      if (v.d) continue;
      const o = { u: Number(u), t, s: v.s || 'C' };
      if (v.n) o.n = v.n;
      logs.push(o);
    }
  }
  // Takibin başladığı ilk gün (öncesi "gelmedi" sayılmasın)
  let firstLog = null;
  const mk = q.first ? ((await L.redis('KEYS', L.P + 'l:*')) || []) : [];
  if (mk.length) {
    mk.sort();
    const f = (await L.redis('HKEYS', mk[0])) || [];
    for (const x of f) { const t = x.split('|')[1]; if (t && (!firstLog || t < firstLog)) firstLog = t; }
  }
  logs.sort((x, y) => (x.t < y.t ? -1 : x.t > y.t ? 1 : x.u - y.u));

  L.send(res, 200, {
    from, to, today,
    settings,
    personnel: parse(r[1], []),
    bridge: parse(r[2], null),
    bridgeKey: r[3],
    pending: (r[4] || []).map(x => parse(x, {})),
    logs,
    firstLog: firstLog ? firstLog.slice(0, 10) : null,
    serverTime: new Date().toISOString(),
  });
});
