// Genauigkeits-Prüfstand: realistische Würfe (synth2.js) durch die echte Erkennung, Fehler in mm + Feld-Trefferquote.
// Aufruf: node test/bench.js [anzahlAufnahmen] [szene]   (z. B. node test/bench.js 20 nutzer)
const Board = require('../public/board.js');
const F = require('../public/boardfinder.js');
const Det = require('../public/detector.js');
const S = require('./synth2.js');

const SCENES = {
  // wie beim Nutzer: Handy schräg links unten, weiter weg, Hochformat-Ausschnitt
  nutzer: { W: 864, H: 1152, f: 2300, pos: [-480, 520, -1550], light: [0.05, 0.2, 1], shadow: 0.12, noise: 3.2, blur: 0.6 }, // Ringlicht: kaum Schatten
  // wie nutzer, aber Deckenlicht: deutlicher Schatten unter dem Pfeil
  schatten: { W: 864, H: 1152, f: 2300, pos: [-480, 520, -1550], light: [0.1, 0.7, 1], shadow: 0.4, noise: 3.2, blur: 0.6 },
  // Handy mittig unter der Scheibe, schaut schräg nach oben
  unten: { W: 864, H: 1152, f: 2100, pos: [0, 760, -1350], light: [0.0, 0.5, 1], shadow: 0.35, noise: 3, blur: 0.55 },
  // stark von der Seite, nah
  seite: { W: 1080, H: 1080, f: 1500, pos: [-820, 180, -1000], light: [-0.25, 0.6, 1], shadow: 0.4, noise: 3, blur: 0.5 },
  // fast frontal, weit weg (wenig Pixel)
  weit: { W: 720, H: 960, f: 1900, pos: [-150, 300, -2100], light: [0.1, 0.45, 1], shadow: 0.25, noise: 3.5, blur: 0.65 },
};

function runScene(name, turns, seed = 7, hooks = {}) {
  const sc = SCENES[name];
  const rnd = S.mulberry(seed);
  const cam = S.camera({ w: sc.W, h: sc.H, f: sc.f, pos: sc.pos });
  const base = S.renderBoard(cam);
  const { W, H } = sc;
  const det = new Det.DartDetector({});
  if (hooks.setup) hooks.setup(det);
  if (process.env.SHAW === '0') det.shadowAware = false;
  if (process.env.TIPFIT === '0') det.tipFit = false;
  if (process.env.LUMAMODE === '1') det.lumaMode = true;
  for (const k of ['shKMin', 'shRes', 'shKeep', 'shYp', 'shCmin', 'tipTL', 'tipTC', 'pointBack']) if (process.env[k.toUpperCase()]) det[k] = Number(process.env[k.toUpperCase()]);
  let cur = null;
  det.w = W; det.h = H; det.ensureSize = () => true;
  // Ausschnitt wie in der App: das Auswertebild ist ein Zoom-Ausschnitt aus einem Hochformat-Video (9:16),
  // die volle lange Seite entspricht f/0,72 Pixeln (~70° Bildwinkel)
  if (process.env.NOVIEW !== '1') {
    const L = sc.f / 0.72, fw = L * (9 / 16);
    det.view = { x: 0.5 - W / fw / 2, y: 0.5 - H / L / 2, w: W / fw, h: H / L };
    det.hz = 1;
  }
  det.grab = () => { det.rgba = cur; det.toGray(cur); };
  let img = base, prep = null, prepKey = null;
  const shake = [0, 0];
  const frame = () => {
    const key = img === prepKey ? prepKey : null;
    if (!key || prep.sx !== shake[0] || prep.sy !== shake[1]) { prep = S.prepFrame(img, W, H, { blur: sc.blur, shift: shake }); prep.sx = shake[0]; prep.sy = shake[1]; prepKey = img; }
    return S.noiseFrame(prep, W, H, rnd, { noise: sc.noise, gain: 1 + (rnd() - 0.5) * 0.02 });
  };
  const tick = (n) => { for (let k = 0; k < n; k++) { cur = frame(); const t0 = Date.now(); det.tick(); tickMs += Date.now() - t0; nTick++; } };
  let tickMs = 0, nTick = 0;
  cur = frame(); det.grab();
  const ac = det.autoCalibrate();
  if (!ac) return { name, error: 'Scheibe nicht gefunden' };
  // richtige Drehung wählen (in der App macht das der Lagesensor / „oben im Bild“)
  const truthN = cam.imgPts.map(([x, y]) => [x / W, y / H]);
  const px = ac.pts.map(([u, v]) => [u * W, v * H]);
  let best = null;
  for (let k = 0; k < 10; k++) {
    const p = F.rotate(px, k * 36).map(([x, y]) => [x / W, y / H]);
    const e = p.reduce((s, q, i) => s + Math.hypot(q[0] - truthN[i][0], q[1] - truthN[i][1]), 0);
    if (!best || e < best.e) best = { e, p };
  }
  det.setCalibration(best.p);
  // Kalibrierfehler in mm (Bildpunkt der echten Stelle -> mm laut Erkennung)
  let calErr = 0, calMax = 0, nC = 0;
  for (let r = 20; r <= 170; r += 30) for (let a = 0; a < 360; a += 30) {
    const [bx, by] = Board.polar(r, a), [u, v] = F.applyH(cam.Hb2i, bx, by);
    const [dx, dy] = F.applyH(det.H, u / W, v / H);
    const e = Math.hypot(dx - bx, dy - by); calErr += e; calMax = Math.max(calMax, e); nC++;
  }
  calErr /= nC;
  const got = [];
  if (process.env.DUMP) det.traceTip = [];
  det.cb = { onDart: (d, uv) => { if (uv) d._uv = [uv.u * W, uv.v * H]; if (process.env.DUMP) d._dbg = { trace: det.traceTip.slice(-80), an: det.lastAnalyze, by: det.lastBy, bin: Uint8Array.from(det.lastDebug.bin), rgba: Uint8ClampedArray.from(det.rgba), ref: Uint8Array.from(det.ref.img) }; got.push(d); }, onCleared: () => det.startTurn() };
  det.startTurn();
  tick(10);
  const res = [];
  const pickTarget = () => {
    const u = rnd();
    let p;
    if (u < 0.4) p = [(rnd() - 0.5) * 22, -103 + (rnd() - 0.5) * 22];             // um die T20
    else if (u < 0.55) p = Board.polar(103 + (rnd() - 0.5) * 22, 198 + (rnd() - 0.5) * 18); // T19
    else if (u < 0.65) p = Board.polar(rnd() * 22, rnd() * 360);                  // Bull
    else { const r = Math.sqrt(rnd()) * 168, a = rnd() * 360; p = Board.polar(r, a); }
    return p;
  };
  for (let t = 0; t < turns; t++) {
    img = Float32Array.from(base);
    const inTurn = [];
    const nd = 1 + Math.floor(rnd() * 3);
    const SETS = [
      { flightCol: [128, 62, 170], barrelCol: 105, pointCol: 150, pointR: 1.0 },              // dunkles Wolfram, lila Flight
      { flightCol: [40, 140, 205], barrelCol: 175, pointCol: 185, pointR: 1.1 },              // silbernes Barrel, blauer Flight
      { flightCol: [30, 30, 34], barrelCol: 120, pointCol: 165, shaftCol: [200, 30, 30], pointR: 0.95 }, // schwarzer Flight
      { flightCol: [235, 235, 230], barrelCol: 95, pointCol: 140, pointR: 1.05 },             // weißer Flight
      { flightCol: [230, 200, 40], barrelCol: 160, pointCol: 200, pointR: 0.9 },              // gelb, sehr helle Spitze
    ];
    const set = SETS[t % SETS.length];
    for (let k = 0; k < nd; k++) {
      const tip = pickTarget();
      const dir = S.dartDir(rnd);
      img = Float32Array.from(img);
      S.drawDart(img, cam, tip, dir, { lightDir: sc.light, shadowStrength: sc.shadow * Number(process.env.SHADOW ?? 1), flightRot: rnd() * Math.PI, pointVis: 19 + rnd() * 9, ...set });
      // Einschlag: kurze Erschütterung, danach steht die Kamera minimal versetzt
      shake[0] = (rnd() - 0.5) * 0.6; shake[1] = (rnd() - 0.5) * 0.6;
      const before = got.length;
      tick(9);
      const d = got.length > before ? got[before] : null;
      const truth = Board.score(tip[0], tip[1]);
      const r = { tip, truth: Board.label(truth), dir, set: t % 5, bg: (() => { const sc0 = Board.score(tip[0], tip[1]); if (sc0.seg === 25) return sc0.mult === 2 ? 'bull' : 'gruen25'; const i = Board.ORDER.indexOf(sc0.seg), even = i % 2 === 0; return sc0.mult >= 2 ? (even ? 'rot' : 'gruen') : even ? 'schwarz' : 'creme'; })() };
      if (d) {
        r.got = Board.label(d); r.err = Math.hypot(d.x - tip[0], d.y - tip[1]); r.ex = d.x - tip[0]; r.ey = d.y - tip[1]; r.ok = r.got === r.truth;
        // Fehler aufgeteilt: entlang der Pfeilrichtung (im Bild) und quer dazu
        const [u0, v0] = F.applyH(cam.Hb2i, tip[0], tip[1]);
        const [u1, v1] = F.applyH(cam.Hb2i, d.x, d.y);
        const p0 = cam.project([tip[0], tip[1], 0]), p1 = cam.project([tip[0] + dir[0] * 20, tip[1] + dir[1] * 20, dir[2] * 20]);
        const ax = [p1[0] - p0[0], p1[1] - p0[1]], al = Math.hypot(...ax) || 1;
        r.along = ((u1 - u0) * ax[0] + (v1 - v0) * ax[1]) / al; // Pixel, + = Richtung Flight (Spitze zu kurz)
        r.perp = (-(u1 - u0) * ax[1] + (v1 - v0) * ax[0]) / al;
        r.extra = got.length - before - 1;
        if (d.bdir) { r.malong = (d.x - tip[0]) * d.bdir[0] + (d.y - tip[1]) * d.bdir[1]; r.mperp = -(d.x - tip[0]) * d.bdir[1] + (d.y - tip[1]) * d.bdir[0]; } // mm, + = über die Spitze hinaus
        // im Bild (ohne Kalibrierfehler): erkannte Spitze vs. echte Spitze, in Pixeln entlang/quer
        if (d._uv) {
          const ex = d._uv[0] - u0, ey = d._uv[1] - v0;
          r.ialong = (ex * ax[0] + ey * ax[1]) / al; r.iperp = (-ex * ax[1] + ey * ax[0]) / al;
          // Kalibrierfehler an der Spitze (mm): erkannte Bildstelle mit echter vs. erkannter Kalibrierung
          const [bx2, by2] = F.applyH(cam.Hi2b, d._uv[0], d._uv[1]);
          r.calTip = Math.hypot(bx2 - d.x, by2 - d.y);
          r.ierr = Math.hypot(bx2 - tip[0], by2 - tip[1]); // Fehler in mm nur durch die Spitzen-Lage im Bild
        }
      } else { r.missing = true; r.why = (det.lastDebug && det.lastDebug.rejected ? det.lastDebug.rejected.join('/') : '') + ' | ' + (det.lastStatus || ''); }
      if (d && d._dbg && process.env.PROFILE && det.lastTipInfo) {
        // Profil entlang der Achse: Unterschied Helligkeit/Farbe (bestes q quer) + Hintergrund
        const T = det.lastTipInfo, C = T.C, nx = -T.dir[1], ny = T.dir[0];
        const [tu, tv] = cam.project([tip[0], tip[1], 0]);
        const tTrue = (tu - 0.5 - T.o[0]) * T.dir[0] + (tv - 0.5 - T.o[1]) * T.dir[1];
        const rows = [];
        for (let k = -12; k <= 10; k += 0.5) {
          const t = T.front + T.s * k;
          let best = null;
          for (let q = T.lat - 2; q <= T.lat + 2; q += 0.5) {
            const x = Math.round(T.o[0] + T.dir[0] * t + nx * q), y = Math.round(T.o[1] + T.dir[1] * t + ny * q), i = y * W + x;
            C.at(x, y); const p = C.pixel(i);
            if (p && (!best || Math.max(p[0], p[1]) > Math.max(best[0], best[1]))) best = [p[0], p[1], q, p[2] ? 'S' : '-', JSON.stringify(C.explain(i))];
          }
          rows.push(`${k.toFixed(1).padStart(5)} t=${(T.s * (t - tTrue)).toFixed(1).padStart(5)} dY=${best ? best[0].toFixed(1).padStart(5) : '  -  '} dC=${best ? best[1].toFixed(1).padStart(5) : '  -  '} q=${best ? best[2] : '-'} ${best ? best[3] : '-'} ${best ? best[4] : '-'}`);
        }
        d._dbg.profile = `fit ${JSON.stringify(det.lastFit)}\nfront ext=${T.ext} tipT-front=${(T.s * (T.tipT - T.front)).toFixed(2)} (t: + = über die echte Spitze hinaus)\n` + rows.join('\n');
      }
      if (d && d.unsure) r.unsure = true;
      if (d && d._dbg) { r.dbg = d._dbg; r.dbg.det = [d.x, d.y]; r.dbg.uv = d._uv; delete d._dbg; }
      if (hooks.each) hooks.each(r, det);
      if (process.env.DUMP && r.dbg && (process.env.DUMPERR ? r.err > Number(process.env.DUMPERR) : process.env.DUMPSHORT ? r.ialong < -Number(process.env.DUMPSHORT) : process.env.DUMPLONG ? r.ialong > Number(process.env.DUMPLONG) : (!r.ok || process.env.DUMPALL))) dump(process.env.DUMP, `${name}_${res.length}_${r.truth}_${r.got}`, r, cam, W, H, det);
      if (r.dbg) { r.an = r.dbg.an; r.by = r.dbg.by; delete r.dbg; }
      res.push(r);
      inTurn.push(tip);
    }
    // Pfeile ziehen
    det.phase = 'pull';
    img = base; shake[0] = shake[1] = 0;
    tick(10);
    det.phase = 'throw';
    if (det.awaitClear || det.turnDarts) det.startTurn();
  }
  const out = summarize(name, res, { calErr, calMax });
  out.tickMs = tickMs / Math.max(1, nTick);
  return out;
}

// Ausschnitt um den Pfeil als Bild speichern: Kamerabild, Unterschied (gelb), echte Spitze/Achse (grün), erkannt (rot)
function dump(dir, tag, r, cam, W, H, det) {
  const fs = require('fs'), path = require('path');
  fs.mkdirSync(dir, { recursive: true });
  const [tu, tv] = cam.project([r.tip[0], r.tip[1], 0]);
  const [fu, fv] = cam.project([r.tip[0] + r.dir[0] * 150, r.tip[1] + r.dir[1] * 150, r.dir[2] * 150]);
  const [du, dv] = r.dbg.uv || F.applyH(cam.Hb2i, r.dbg.det[0], r.dbg.det[1]);
  const x0 = Math.floor(Math.min(tu, fu, du) - 40), x1 = Math.ceil(Math.max(tu, fu, du) + 40), y0 = Math.floor(Math.min(tv, fv, dv) - 40), y1 = Math.ceil(Math.max(tv, fv, dv) + 40);
  const cw = x1 - x0, ch = y1 - y0, Z = 3;
  const out = Buffer.alloc(cw * Z * ch * Z * 3 * 2);
  const OW = cw * Z * 2;
  const put = (X, Y, c) => { if (X < 0 || Y < 0 || X >= OW || Y >= ch * Z) return; const j = (Y * OW + X) * 3; out[j] = c[0]; out[j + 1] = c[1]; out[j + 2] = c[2]; };
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const sx = x + x0, sy = y + y0, inside = sx >= 0 && sy >= 0 && sx < W && sy < H, i = sy * W + sx;
    const c = inside ? [r.dbg.rgba[i * 4], r.dbg.rgba[i * 4 + 1], r.dbg.rgba[i * 4 + 2]] : [0, 0, 0];
    const b = inside && r.dbg.bin[i];
    const g = inside ? r.dbg.ref[i] : 0;
    for (let yy = 0; yy < Z; yy++) for (let xx = 0; xx < Z; xx++) {
      put(x * Z + xx, y * Z + yy, c);
      put(cw * Z + x * Z + xx, y * Z + yy, b ? [255, 220, 0] : [g * 0.6, g * 0.6, g * 0.6]);
    }
  }
  const line = (ua, va, ub, vb, c) => { const n = Math.ceil(Math.hypot(ub - ua, vb - va) * Z * 2) + 1; for (let k = 0; k <= n; k++) { const u = ua + ((ub - ua) * k) / n, v = va + ((vb - va) * k) / n; for (const off of [0, cw * Z]) put(Math.round((u - x0) * Z) + off, Math.round((v - y0) * Z), c); } };
  const cross = (u, v, c) => { line(u - 4, v, u + 4, v, c); line(u, v - 4, u, v + 4, c); };
  line(tu, tv, fu, fv, [0, 255, 0]);
  cross(tu, tv, [0, 255, 0]);
  cross(du, dv, [255, 0, 0]);
  const file = path.join(dir, tag.replace(/[^A-Za-z0-9_\-]/g, '_') + '.ppm');
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`P6 ${OW} ${ch * Z} 255\n`), out]));
  fs.writeFileSync(file.replace('.ppm', '.txt'), `${r.truth} -> ${r.got} err ${r.err.toFixed(1)} mm along ${r.along.toFixed(1)} perp ${r.perp.toFixed(1)}\nby=${r.dbg.by}\n${r.dbg.an}\nialong ${r.ialong != null ? r.ialong.toFixed(2) : '?'}\ntrace ${JSON.stringify(r.dbg.trace)}\n${r.dbg.profile || ''}\n`);
}

function summarize(name, res, cal) {
  const det = res.filter((r) => !r.missing);
  const errs = det.map((r) => r.err).sort((a, b) => a - b);
  const q = (p) => errs.length ? errs[Math.min(errs.length - 1, Math.floor(p * errs.length))] : NaN;
  const ok = det.filter((r) => r.ok).length;
  const along = det.map((r) => r.along), mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  return {
    name, n: res.length, found: det.length, missing: res.length - det.length, extra: det.reduce((s, r) => s + Math.max(0, r.extra || 0), 0),
    ok, okPct: (100 * ok) / res.length, mean: mean(errs), median: q(0.5), p90: q(0.9), max: errs[errs.length - 1],
    alongMean: mean(along), perpMean: mean(det.map((r) => r.perp)), cal, res,
  };
}

function fmt(s) {
  if (s.error) return `${s.name}: ${s.error}`;
  return `${s.name.padEnd(7)} Felder richtig ${s.ok}/${s.n} (${s.okPct.toFixed(1)} %) | erkannt ${s.found}/${s.n}, doppelt ${s.extra} | Fehler mm: Ø ${s.mean.toFixed(2)}  Median ${s.median.toFixed(2)}  90 % ${s.p90.toFixed(2)}  max ${s.max.toFixed(1)} | entlang Pfeil Ø ${s.alongMean.toFixed(2)} px, quer ${s.perpMean.toFixed(2)} px | Kalibrierung Ø ${s.cal.calErr.toFixed(2)} mm (max ${s.cal.calMax.toFixed(2)})`;
}

module.exports = { runScene, SCENES, fmt, summarize };

if (require.main === module) {
  const turns = Number(process.argv[2] || 12);
  const only = process.argv[3] ? process.argv[3].split(',') : null;
  const seed = Number(process.argv[4] || 7);
  const all = [];
  for (const name of Object.keys(SCENES)) {
    if (only && !only.includes(name)) continue;
    const t0 = Date.now();
    const s = runScene(name, turns, seed);
    if (process.env.JSON) require('fs').appendFileSync(process.env.JSON, JSON.stringify({ name, seed, n: s.n, ok: s.ok, found: s.found, extra: s.extra, mean: s.mean, median: s.median, p90: s.p90, errs: s.res.map((r) => (r.missing ? null : +r.err.toFixed(2))), along: s.res.map((r) => (r.missing ? null : +r.along.toFixed(2))), perp: s.res.map((r) => (r.missing ? null : +r.perp.toFixed(2))), ok: s.res.map((r) => !!r.ok), malong: s.res.map((r) => (r.malong == null ? null : +r.malong.toFixed(2))), mperp: s.res.map((r) => (r.mperp == null ? null : +r.mperp.toFixed(2))), unsure: s.res.map((r) => !!r.unsure), set: s.res.map((r) => r.set), bg: s.res.map((r) => r.bg), dist: s.res.map((r) => r.dist ?? null), ialong: s.res.map((r) => (r.ialong == null ? null : +r.ialong.toFixed(2))), iperp: s.res.map((r) => (r.iperp == null ? null : +r.iperp.toFixed(2))), ierr: s.res.map((r) => (r.ierr == null ? null : +r.ierr.toFixed(2))), calTip: s.res.map((r) => (r.calTip == null ? null : +r.calTip.toFixed(2))), by: s.res.map((r) => r.by || null), tip: s.res.map((r) => r.tip.map((v) => +v.toFixed(1))), tickMs: s.tickMs }) + '\n');
    all.push(s);
    console.log(fmt(s), `(${((Date.now() - t0) / 1000).toFixed(0)} s, ${s.tickMs ? s.tickMs.toFixed(0) : '?'} ms/Bild)`);
    if (process.env.DETAIL) for (const r of s.res) if (!r.ok || process.env.DETAIL === '2') console.log('   ', r.truth, '->', r.got || 'nicht erkannt', r.err != null ? r.err.toFixed(1) + ' mm' : '', r.along != null ? `entlang ${r.along.toFixed(1)} quer ${r.perp.toFixed(1)}` : '', 'bei', r.tip.map((v) => v.toFixed(0)).join(','), r.by || '', r.why || '', process.env.DETAIL === '2' ? r.an || '' : '');
  }
  if (all.length > 1) {
    const res = all.flatMap((s) => s.res || []);
    console.log(fmt(summarize('gesamt', res, { calErr: all.reduce((a, s) => a + (s.cal ? s.cal.calErr : 0), 0) / all.length, calMax: Math.max(...all.map((s) => (s.cal ? s.cal.calMax : 0))) })));
  }
}
