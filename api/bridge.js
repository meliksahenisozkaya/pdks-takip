// Bilgisayardaki köprünün konuştuğu uç: kayıt gönderme, komut alma, sonuç bildirme
const L = require('./_lib');

module.exports = L.wrap(async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST gerekli' });
  const key = await L.redis('GET', L.P + 'bridgekey');
  if (!key || req.headers['x-bridge-key'] !== key) return L.send(res, 401, { error: 'Köprü anahtarı geçersiz.' });
  const b = L.body(req);

  if (b.op === 'push') {
    const logs = Array.isArray(b.logs) ? b.logs : [];
    const cmds = [];
    for (const l of logs) {
      const u = parseInt(l.u, 10), t = String(l.t || '');
      if (!(u > 0) || !L.T_RE.test(t)) continue;
      cmds.push(['HSETNX', L.monthKey(t), u + '|' + t, JSON.stringify({ s: l.s === 'I' ? 'I' : 'C', v: Number(l.v) || 0 })]);
    }
    const r = cmds.length ? await L.pipeline(cmds) : [];
    const added = r.filter(x => x === 1).length;
    return L.send(res, 200, { ok: true, received: cmds.length, added });
  }

  if (b.op === 'poll') {
    const status = b.status || {};
    status.seen = new Date().toISOString();
    const r = await L.pipeline([
      ['SET', L.P + 'bridge', JSON.stringify(status)],
      ['LRANGE', L.P + 'cmd', '0', '-1'],
      ['DEL', L.P + 'cmd'],
      ['GET', L.P + 'settings'],
    ]);
    let syncMinutes = 5;
    try { syncMinutes = JSON.parse(r[3] || '{}').syncMinutes || 5; } catch {}
    const commands = (r[1] || []).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
    return L.send(res, 200, { ok: true, commands, syncMinutes });
  }

  if (b.op === 'result') {
    const id = String(b.id || '');
    if (!id) return L.send(res, 400, { error: 'id yok' });
    const val = JSON.stringify({ ok: !!b.ok, error: b.error || '', data: b.data == null ? null : b.data, at: new Date().toISOString() });
    await L.pipeline([['HSET', L.P + 'cmdres', id, val], ['EXPIRE', L.P + 'cmdres', '86400']]);
    return L.send(res, 200, { ok: true });
  }

  L.send(res, 400, { error: 'bilinmeyen işlem' });
});
