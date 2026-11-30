const L = require('./_lib');

module.exports = L.wrap(async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST gerekli' });
  const b = L.body(req);
  const pw = String(b.password || '');
  let a = await L.getJson('auth', null);

  if (!a) {
    if (pw.length < 4) return L.send(res, 400, { error: 'Şifre en az 4 karakter olmalı.' });
    const salt = L.rnd(16);
    a = { salt, hash: L.sha(salt + ':' + pw) };
    await L.setJson('auth', a);
    if (!(await L.redis('GET', L.P + 'bridgekey'))) await L.redis('SET', L.P + 'bridgekey', L.rnd(20));
    return L.send(res, 200, { token: L.tokenFor(a), created: true });
  }

  if (L.sha(a.salt + ':' + pw) !== a.hash) {
    await new Promise(r => setTimeout(r, 800));
    return L.send(res, 401, { error: 'Şifre yanlış.' });
  }

  if (b.op === 'change') {
    const np = String(b.newPassword || '');
    if (np.length < 4) return L.send(res, 400, { error: 'Yeni şifre en az 4 karakter olmalı.' });
    const salt = L.rnd(16);
    a = { salt, hash: L.sha(salt + ':' + np) };
    await L.setJson('auth', a);
  }
  return L.send(res, 200, { token: L.tokenFor(a) });
});
