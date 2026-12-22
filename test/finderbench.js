// Prüfstand Scheibensuche: node test/finderbench.js [Anzahl=60] [Start-Seed=1] [old|new]
// Erzeugt realistische Räume (scenegen.js) und misst, wie oft die Scheibe richtig gefunden wird und wie lange es dauert.
const fs = require('fs');
const path = require('path');
const { makeScene, calibError } = require('./scenegen.js');
const F = require('../public/boardfinder.js');

const N = Number(process.argv[2] || 60), S0 = Number(process.argv[3] || 1), which = process.argv[4] || 'new';
const CACHE = process.env.FB_CACHE || path.join(require('os').tmpdir(), 'dartscan-fbcache');
fs.mkdirSync(CACHE, { recursive: true });
function scene(seed) {
  const f = path.join(CACHE, 's' + seed + '.bin'), j = path.join(CACHE, 's' + seed + '.json');
  if (fs.existsSync(f) && fs.existsSync(j)) {
    const meta = JSON.parse(fs.readFileSync(j, 'utf8'));
    return { ...meta, rgba: new Uint8ClampedArray(fs.readFileSync(f)) };
  }
  const s = makeScene(seed);
  fs.writeFileSync(f, Buffer.from(s.rgba.buffer));
  fs.writeFileSync(j, JSON.stringify({ w: s.w, h: s.h, gt: s.gt, info: s.info }));
  return s;
}
const find = which === 'old' ? F.findBoardOld : F.findBoard;
const res = [];
for (let k = 0; k < N; k++) {
  const seed = S0 + k;
  const s = scene(seed);
  const t0 = Date.now();
  let r = null, err = null;
  try { r = find(s.rgba, s.w, s.h); } catch (e) { err = e.message; }
  const ms = Date.now() - t0;
  const q = r ? r.quality : null;
  const found = r && (which === 'old' ? r.quality >= 0.12 : r.sure);
  const e = found ? calibError(r.pts, s.gt) : Infinity;
  // richtig: unter 2,5 mm oder unter 0,8 Pixel (sehr kleine Scheibe – genauer geht es mit so wenig Pixeln nicht)
  const Rpx = Math.hypot(s.gt[0][0] - s.gt[2][0], s.gt[0][1] - s.gt[2][1]) / 2;
  const ok = e < Math.max(2.5, (0.8 * 170) / Rpx), wrong = found && e >= 10;
  res.push({ seed, ok, wrong, e, q, ms, info: s.info, err });
  if (process.env.V) console.log(seed, ok ? 'OK ' : wrong ? 'FALSCH' : 'nicht', Number.isFinite(e) ? e.toFixed(2) + 'mm' : '-', 'q', q != null ? q.toFixed(3) : '-', ms + 'ms', JSON.stringify(s.info), err || '');
}
const okN = res.filter((r) => r.ok).length, wrongN = res.filter((r) => r.wrong).length;
const ms = res.map((r) => r.ms).sort((a, b) => a - b);
console.log(`${which}: richtig ${okN}/${N} (${Math.round((100 * okN) / N)} %), falsch gefunden ${wrongN}, Zeit Median ${ms[ms.length >> 1]} ms, 90 % ${ms[Math.floor(ms.length * 0.9)]} ms, max ${ms[ms.length - 1]} ms`);
// nach Merkmalen aufschlüsseln
const by = (key, fn) => {
  const g = {};
  for (const r of res) { const k = fn(r.info); (g[k] = g[k] || []).push(r); }
  console.log(' ' + key + ': ' + Object.entries(g).map(([k, v]) => `${k} ${v.filter((r) => r.ok).length}/${v.length}`).join(', '));
};
by('Catchring', (i) => i.surround);
by('Kabinett', (i) => (i.cabinet ? 'ja' : 'nein'));
by('Ringlicht', (i) => (i.ledRing ? 'ja' : 'nein'));
by('Licht', (i) => (i.light < 0.6 ? 'dunkel' : i.light < 0.9 ? 'mittel' : 'hell'));
by('Farbstich', (i) => i.tint);
by('Sättigung', (i) => (i.sat < 0.65 ? 'blass' : i.sat < 0.9 ? 'mittel' : 'kräftig'));
by('Winkel', (i) => (Math.abs(i.az) > 40 || i.el < -35 ? 'steil' : 'normal'));
by('Abstand', (i) => (i.dist > 2000 ? 'weit' : 'nah'));
by('Poster', (i) => (i.posters ? 'ja' : 'nein'));
by('Pfeile', (i) => (i.darts ? 'ja' : 'nein'));
if (process.env.FAILS) console.log('Fehlschläge:', res.filter((r) => !r.ok).map((r) => r.seed).join(' '));
