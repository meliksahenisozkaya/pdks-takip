// Panelden yapılan değişiklikler: ayarlar, personel, manuel hareket ekle/sil, cihaza komut
const L = require('./_lib');

const CMD_TYPES = { sync: 'Kayıtları çek', time: 'Cihaz saatini ayarla', users: 'Cihazdaki kişileri getir', test: 'Bağlantı testi', clear: 'Cihaz hafızasını temizle', reimport: 'Eski impro kayıtlarını tekrar aktar', setnames: 'İsimleri cihaza yaz' };

module.exports = L.wrap(async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST gerekli' });
  const a = await L.auth(req);
  if (!a.ok) return L.send(res, 401, { error: 'login' });
  const b = L.body(req);

  switch (b.op) {
    case 'settings': {
      const s = b.settings || {};
      const clean = {
        companyName: String(s.companyName || '').slice(0, 100),
        syncMinutes: Math.max(1, Math.min(120, Number(s.syncMinutes) || 5)),
        rules: s.rules || {},
      };
      await L.setJson('settings', clean);
      return L.send(res, 200, { ok: true });
    }
    case 'personnel': {
      if (!Array.isArray(b.personnel)) return L.send(res, 400, { error: 'liste bekleniyor' });
      await L.setJson('personnel', b.personnel.slice(0, 5000));
      return L.send(res, 200, { ok: true });
    }
    case 'addLog': {
      const u = parseInt(b.u, 10), t = String(b.t || '');
      if (!(u > 0) || !L.T_RE.test(t)) return L.send(res, 400, { error: 'Personel ve tarih/saat gerekli.' });
      const key = L.monthKey(t), f = u + '|' + t;
      const ex = await L.redis('HGET', key, f);
      if (ex) {
        const v = JSON.parse(ex);
        if (!v.d) return L.send(res, 400, { error: 'Bu saatte zaten kayıt var.' });
        v.d = 0; v.n = String(b.n || ''); await L.redis('HSET', key, f, JSON.stringify(v));
      } else {
        await L.redis('HSET', key, f, JSON.stringify({ s: 'M', n: String(b.n || '').slice(0, 200) }));
      }
      return L.send(res, 200, { ok: true });
    }
    case 'deleteLog': {
      const u = parseInt(b.u, 10), t = String(b.t || '');
      if (!(u > 0) || !L.T_RE.test(t)) return L.send(res, 400, { error: 'hatalı kayıt' });
      const key = L.monthKey(t), f = u + '|' + t;
      const ex = await L.redis('HGET', key, f);
      if (!ex) return L.send(res, 404, { error: 'Kayıt bulunamadı.' });
      const v = JSON.parse(ex);
      if (v.s === 'M') await L.redis('HDEL', key, f);
      else { v.d = 1; await L.redis('HSET', key, f, JSON.stringify(v)); } // cihazdan tekrar gelirse geri dönmesin
      return L.send(res, 200, { ok: true });
    }
    case 'command': {
      if (!CMD_TYPES[b.type]) return L.send(res, 400, { error: 'bilinmeyen komut' });
      const cmd = { id: L.rnd(6), type: b.type, at: new Date().toISOString() };
      if (b.type === 'setnames' && Array.isArray(b.data)) cmd.data = b.data.slice(0, 3000).map(x => ({ id: parseInt(x.id, 10), name: String(x.name || '').slice(0, 24) })).filter(x => x.id > 0);
      await L.redis('RPUSH', L.P + 'cmd', JSON.stringify(cmd));
      return L.send(res, 200, { ok: true, id: cmd.id });
    }
    case 'result': {
      const id = String(b.id || '');
      const v = await L.redis('HGET', L.P + 'cmdres', id);
      return L.send(res, 200, { done: !!v, result: v ? JSON.parse(v) : null });
    }
    case 'clearLogs': {
      // Seçilen tarih aralığındaki tüm hareketleri siteden kalıcı olarak siler
      const from = String(b.from || ''), to = String(b.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return L.send(res, 400, { error: 'Geçerli bir tarih aralığı seçin.' });
      const ms = L.months(from.slice(0, 7), to.slice(0, 7));
      const all = await L.pipeline(ms.map(m => ['HGETALL', L.P + 'l:' + m]));
      const del = [];
      ms.forEach((m, i) => {
        const h = all[i] || [];
        const fields = [];
        for (let k = 0; k < h.length; k += 2) { const t = h[k].split('|')[1] || ''; const d = t.slice(0, 10); if (d >= from && d <= to) fields.push(h[k]); }
        for (let k = 0; k < fields.length; k += 500) del.push(['HDEL', L.P + 'l:' + m, ...fields.slice(k, k + 500)]);
      });
      const r = del.length ? await L.pipeline(del) : [];
      return L.send(res, 200, { ok: true, deleted: r.reduce((a, x) => a + (Number(x) || 0), 0) });
    }
    case 'newBridgeKey': {
      const k = L.rnd(20);
      await L.redis('SET', L.P + 'bridgekey', k);
      return L.send(res, 200, { bridgeKey: k });
    }
  }
  L.send(res, 400, { error: 'bilinmeyen işlem' });
});
