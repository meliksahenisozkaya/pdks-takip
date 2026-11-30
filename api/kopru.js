// Köprü kurulum paketini (zip) bu sitenin anahtarıyla hazırlayıp indirir
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const L = require('./_lib');

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(); const dt = ((d.getFullYear() - 1980) << 25) | ((d.getMonth() + 1) << 21) | (d.getDate() << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'); const raw = f.data; const comp = zlib.deflateRawSync(raw, { level: 9 }); const crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(dt >>> 0, 10); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(dt >>> 0, 12); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42); central.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

module.exports = L.wrap(async (req, res) => {
  const a = await L.auth(req);
  if (!a.ok) return L.send(res, 401, { error: 'login' });
  let key = await L.redis('GET', L.P + 'bridgekey');
  if (!key) { key = L.rnd(20); await L.redis('SET', L.P + 'bridgekey', key); }
  const q = req.query || {};
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const cfg = {
    site: 'https://' + host,
    anahtar: key,
    cihazIp: /^[\d.]+$/.test(q.ip || '') ? q.ip : '192.168.2.225',
    cihazPort: Number(q.port) || 5005,
    makineNo: Number(q.makine) || 1,
    cihazSifre: Number(q.sifre) || 0,
  };
  const dir = path.join(__dirname, '_kopru');
  const files = fs.readdirSync(dir).sort().map(n => ({ name: 'PDKS Kopru/' + n, data: fs.readFileSync(path.join(dir, n)) }));
  files.push({ name: 'PDKS Kopru/ayar.json', data: Buffer.from(JSON.stringify(cfg, null, 2).replace(/\n/g, '\r\n') + '\r\n', 'utf8') });
  files.push({ name: 'PDKS Kopru/OKU-BENI.txt', data: Buffer.from([
    'PDKS KOPRU KURULUMU', '',
    '1) Bu klasoru bilgisayarda kalici bir yere cikarin (ornek: C:\\PDKS Kopru).',
    '2) kur.bat dosyasina cift tiklayin. Cihaz testi yapilir ve kopru arka planda baslar.',
    '3) Bilgisayar her acildiginda kopru kendiliginden calisir.', '',
    'Not: Ayni anda tek bilgisayarda kurulu olmasi onerilir. Eski bilgisayardakini kaldir.bat ile kaldirin.',
    'ayar.json icindeki anahtari kimseyle paylasmayin.',
  ].join('\r\n'), 'utf8') });
  const z = zip(files);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="PDKS-Kopru.zip"');
  res.setHeader('Cache-Control', 'no-store');
  res.end(z);
});
