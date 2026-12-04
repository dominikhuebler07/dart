// Realistischer Prüfstand-Renderer: Dartscheibe (Sisal-Struktur, Drähte, Zahlenring) aus beliebiger Kameraposition,
// Pfeile als 3D-Körper (Spitze, Barrel, Schaft, Flight-Kreuz) mit Glanz, Kantenglättung und weichem Schatten,
// Kamerarauschen, leichte Unschärfe (Handy-Video) und kleine Erschütterungen zwischen den Bildern.
// Scheiben-Koordinaten in mm: x rechts, y unten, z in die Wand (Kamera steht bei z < 0).
const Board = require('../public/board.js');
const F = require('../public/boardfinder.js');

// ---------- deterministisches Rauschen (Sisal-Struktur bleibt von Bild zu Bild gleich) ----------
function hash2(ix, iy) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}
function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

const COL = {
  black: [34, 33, 35], cream: [218, 202, 166], red: [188, 34, 38], green: [26, 118, 68],
  ring: [22, 22, 24], num: [222, 222, 216], surround: [18, 18, 20], wall: [128, 125, 118], wire: [178, 181, 186],
};
const RINGS = [6.35, 15.9, 99, 107, 162, 170];

// Farbe der Scheibe an (bx, by) in mm (ohne Beleuchtung)
function boardColor(bx, by, opts) {
  const r = Math.hypot(bx, by);
  if (r > 255) return COL.wall;
  if (r > 226) return COL.surround;
  let c;
  const ang = ((Math.atan2(bx, -by) * 180) / Math.PI + 360) % 360;
  if (r > 170) {
    c = COL.ring;
    // Zahlen (vereinfacht: zwei helle Balken pro Zahl) bei r = 186–206 mm
    const k = Math.round(ang / 18) % 20;
    let da = ang - k * 18; if (da > 180) da -= 360; if (da < -180) da += 360;
    const lat = (da * Math.PI / 180) * r; // seitlicher Abstand in mm
    if (opts.numTex) {
      // echte Ziffern aus einer Textur (Scheibenebene, mm): opts.numTex = { data, size, mmPerPx }
      const T = opts.numTex, px = bx / T.mmPerPx + T.size / 2, py = by / T.mmPerPx + T.size / 2;
      const x0 = Math.floor(px), y0 = Math.floor(py);
      if (x0 >= 0 && y0 >= 0 && x0 < T.size - 1 && y0 < T.size - 1) {
        const fx = px - x0, fy = py - y0, D = T.data, S0 = T.size;
        const v = ((D[y0 * S0 + x0] * (1 - fx) + D[y0 * S0 + x0 + 1] * fx) * (1 - fy) + (D[(y0 + 1) * S0 + x0] * (1 - fx) + D[(y0 + 1) * S0 + x0 + 1] * fx) * fy) / 255;
        if (v > 0) c = [c[0] * (1 - v) + COL.num[0] * v, c[1] * (1 - v) + COL.num[1] * v, c[2] * (1 - v) + COL.num[2] * v];
      }
    } else if (r > 187 && r < 205 && ((lat > -6.5 && lat < -3.5) || (lat > 1.5 && lat < 4.5 && (k % 3 !== 0 || r < 196)))) c = COL.num;
    if (Math.abs(r - 184.5) < 0.45) c = COL.wire; // Zahlenring-Draht
  } else {
    const d = Board.score(bx, by);
    const i = Board.ORDER.indexOf(d.seg), even = i % 2 === 0;
    c = d.mult >= 2 ? (even ? COL.red : COL.green) : even ? COL.black : COL.cream;
    if (d.seg === 25) c = d.mult === 2 ? COL.red : COL.green;
  }
  // Sisal: feine Faserpunkte + leichte Wolken
  const n = 0.55 * vnoise(bx * 2.2, by * 2.2) + 0.3 * vnoise(bx * 5.1 + 31, by * 5.1 - 7) + 0.15 * vnoise(bx * 0.35, by * 0.35);
  const tex = 0.86 + 0.28 * n;
  c = [c[0] * tex, c[1] * tex, c[2] * tex];
  // Drähte (Spinne): Ringe und Speichen
  const ww = opts.wire ?? 0.5; // halbe Drahtbreite in mm
  let dw = Infinity;
  if (r <= 171) for (const R of RINGS) dw = Math.min(dw, Math.abs(r - R));
  if (r > 15.9 && r < 170) {
    let a = (ang + 9) % 18; if (a > 9) a = 18 - a; // Winkel zur nächsten Speiche
    dw = Math.min(dw, r * Math.sin((a * Math.PI) / 180));
  }
  if (dw < ww + 0.35) {
    const k2 = Math.max(0, Math.min(1, (ww + 0.35 - dw) / 0.7));
    const hi = 0.85 + 0.3 * Math.max(0, 1 - dw / ww);
    for (let j = 0; j < 3; j++) c[j] = c[j] * (1 - k2) + COL.wire[j] * hi * k2;
  }
  return c;
}

// ---------- Kamera ----------
function camera({ w, h, f, pos, look = [0, 0, 0], roll = 0, cx, cy }) {
  if (cx == null) cx = w / 2;
  if (cy == null) cy = h / 2;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
  const zc = nrm(sub(look, pos));
  let xc = nrm(cross([0, 1, 0], zc)), yc = cross(zc, xc);
  if (roll) { const c = Math.cos(roll), s = Math.sin(roll); [xc, yc] = [xc.map((v, i) => c * v + s * yc[i]), yc.map((v, i) => -s * xc[i] + c * v)]; }
  const project = (X) => {
    const d = sub(X, pos);
    const P = [xc, yc, zc].map((r) => r[0] * d[0] + r[1] * d[1] + r[2] * d[2]);
    return [(f * P[0]) / P[2] + cx, (f * P[1]) / P[2] + cy, P[2]];
  };
  const imgPts = F.CAL_DST.map(([x, y]) => project([x, y, 0]).slice(0, 2));
  const Hb2i = F.solveH(F.CAL_DST, imgPts), Hi2b = F.invertH(Hb2i);
  // Sehstrahl durch einen Bildpunkt (kontinuierliche Koordinaten, Pixelmitte bei +0,5) in Welt-Richtung
  const ray = (u, v) => { const a = (u - cx) / f, b = (v - cy) / f; return [0, 1, 2].map((i) => xc[i] * a + yc[i] * b + zc[i]); };
  return { w, h, f, pos, project, imgPts, Hb2i, Hi2b, ray };
}

// Spitze per Strahlverfolgung: Zylinder (Radius r, Achse dir ab der Eintrittsstelle tip auf der Scheibe, Länge len),
// nur der Teil vor der Scheibe (z < 0) ist sichtbar. Liefert Abdeckung (3x3-Abtastung) je Pixel über put(i, a, side, t).
function traceCylinder(cam, tip, dir, r, len, put) {
  const { w, h, pos } = cam;
  const T = [tip[0], tip[1], 0];
  const E = [T[0] + dir[0] * len, T[1] + dir[1] * len, T[2] + dir[2] * len];
  const a = cam.project(T), b = cam.project(E);
  const rp = (r * cam.f) / Math.min(a[2], b[2]) + 2;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - rp)), x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0]) + rp));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - rp)), y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1]) + rp));
  const O = [pos[0] - T[0], pos[1] - T[1], pos[2] - T[2]];
  const SS = [1 / 6, 0.5, 5 / 6];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let hit = 0, side = 0, tt = 0;
    for (const oy of SS) for (const ox of SS) {
      const D = cam.ray(x + ox, y + oy);
      // |(O + l D) - ((O + l D)·dir) dir|^2 = r^2
      const od = O[0] * dir[0] + O[1] * dir[1] + O[2] * dir[2], dd = D[0] * dir[0] + D[1] * dir[1] + D[2] * dir[2];
      const Op = [O[0] - od * dir[0], O[1] - od * dir[1], O[2] - od * dir[2]], Dp = [D[0] - dd * dir[0], D[1] - dd * dir[1], D[2] - dd * dir[2]];
      const A = Dp[0] * Dp[0] + Dp[1] * Dp[1] + Dp[2] * Dp[2], B = 2 * (Op[0] * Dp[0] + Op[1] * Dp[1] + Op[2] * Dp[2]), C = Op[0] * Op[0] + Op[1] * Op[1] + Op[2] * Op[2] - r * r;
      const disc = B * B - 4 * A * C;
      if (disc < 0) continue;
      const l = (-B - Math.sqrt(disc)) / (2 * A); // vordere Schnittstelle
      const P = [O[0] + l * D[0], O[1] + l * D[1], O[2] + l * D[2]]; // relativ zu T
      const t = P[0] * dir[0] + P[1] * dir[1] + P[2] * dir[2];
      if (t < 0 || t > len || P[2] > 0) continue; // hinter der Scheibenoberfläche oder außerhalb der Länge
      hit++;
      // Lage quer auf dem Zylinder (für Glanz): Anteil der Normalen Richtung Kamera
      const N = [(P[0] - t * dir[0]) / r, (P[1] - t * dir[1]) / r, (P[2] - t * dir[2]) / r];
      side += -(N[0] * D[0] + N[1] * D[1] + N[2] * D[2]) / Math.hypot(...D);
      tt += t;
    }
    if (hit) put(y * w + x, hit / 9, side / hit, tt / hit);
  }
}

// Leere Scheibe als Float-Bild (RGB), 3x3-Supersampling, mit Beleuchtung
function renderBoard(cam, opts = {}) {
  const { w, h, Hi2b } = cam;
  const img = new Float32Array(w * h * 3);
  const L = opts.light ?? 1;
  const SS = [1 / 6, 0.5, 5 / 6];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (const oy of SS) for (const ox of SS) {
      const [bx, by] = F.applyH(Hi2b, x + ox, y + oy);
      const c = boardColor(bx, by, opts);
      const lit = L * (0.94 - 0.1 * (by / 225) - 0.05 * (bx / 225)) * (1 - 0.12 * Math.min(1, Math.hypot(bx, by) / 260) ** 2);
      r += c[0] * lit; g += c[1] * lit; b += c[2] * lit; n++;
    }
    const j = (y * w + x) * 3;
    img[j] = r / n; img[j + 1] = g / n; img[j + 2] = b / n;
  }
  return img;
}

// ---------- Pfeil ----------
// Profil entlang der Achse (t in mm ab Spitze): Spitze (Stahl, spitz zulaufend), Barrel (Wolfram, Rändel), Schaft, Flight
// Sichtbarer Teil der Spitze: zylindrisch (die kegelige Spitze steckt im Sisal), endet stumpf an der Oberfläche.
// opts.pointVis = sichtbare Spitzenlänge (mm), opts.pointR = Radius (mm)
function partsFor(opts) {
  const pv = opts.pointVis ?? 26, pr = opts.pointR ?? 1.0, b = pv;
  return [
    { t0: 0, t1: b, r0: pr, r1: pr * 1.08, kind: 'point', flatStart: true },
    { t0: b, t1: b + 2, r0: pr * 1.08, r1: 2.6, kind: 'barrel' },
    { t0: b + 2, t1: b + 47, r0: 3.1, r1: 3.1, kind: 'barrel' },
    { t0: b + 47, t1: b + 51, r0: 3.1, r1: 2.3, kind: 'barrel' },
    { t0: b + 51, t1: b + 85, r0: 2.3, r1: 2.1, kind: 'shaft' },
  ];
}
const PARTS = partsFor({});
const FLIGHT = { t0: 112, t1: 152, prof: [[0, 2.5], [6, 13], [24, 17], [36, 15], [40, 6]] }; // t0 relativ: Schaftende - 4

function shadeColor(kind, opts, t, sgn) {
  // sgn: -1..1 seitliche Lage auf dem Zylinder (Glanz/Schattierung)
  const nz = Math.sqrt(Math.max(0, 1 - sgn * sgn));
  const lam = 0.45 + 0.55 * Math.max(0, 0.35 * -sgn + 0.94 * nz);
  const spec = Math.pow(Math.max(0, 0.5 * -sgn + 0.87 * nz), 24);
  if (kind === 'point') { const b = opts.pointCol ?? 150; return [b * lam + 110 * spec, b * lam + 110 * spec, (b + 6) * lam + 110 * spec]; }
  if (kind === 'barrel') { const knurl = Math.floor(t / 1.6) % 2 ? 0.75 : 1; const b = (opts.barrelCol ?? 105) * knurl; return [b * lam + 90 * spec, b * lam + 90 * spec, (b + 4) * lam + 90 * spec]; }
  const s = opts.shaftCol || [28, 28, 32];
  return [s[0] * lam + 40 * spec, s[1] * lam + 40 * spec, s[2] * lam + 40 * spec];
}

// Zeichnet einen Pfeil in img (Float RGB). tip = [bx, by] (mm), dir = Richtung aus der Scheibe (3D, z < 0)
function drawDart(img, cam, tip, dir, opts = {}) {
  const { w, h } = cam;
  const cov = new Float32Array(w * h), col = new Float32Array(w * h * 3);
  const touched = [];
  const P = (t) => [tip[0] + dir[0] * t, tip[1] + dir[1] * t, dir[2] * t];
  const put = (i, a, c) => { if (a > cov[i]) { if (!cov[i]) touched.push(i); cov[i] = a; col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2]; } };
  // Körper (Spitze, Barrel, Schaft) als Kapseln im Bild, von hinten (Spitze) nach vorn gezeichnet
  const STEP = 0.5;
  const parts = partsFor(opts);
  if (opts.trace !== false) {
    const pr = opts.pointR ?? 1.0, pv = opts.pointVis ?? 26;
    // nz = Anteil der Normalen Richtung Kamera (1 = Mitte des Zylinders, 0 = Rand) -> Glanzlage wie shadeColor
    const A0 = cam.project(P(0)), A1 = cam.project(P(pv));
    const ex = A1[0] - A0[0], ey = A1[1] - A0[1], el = Math.hypot(ex, ey) || 1;
    traceCylinder(cam, tip, dir, pr, pv, (i, a, nz, t) => {
      // seitliche Lage auf dem Zylinder (-1..1) mit Vorzeichen aus der Bildlage zur Achse
      const x = (i % w) + 0.5 - A0[0], y = ((i / w) | 0) + 0.5 - A0[1];
      const sideSign = (x * -ey + y * ex) / el >= 0 ? 1 : -1;
      put(i, a, shadeColor('point', opts, t, sideSign * Math.sqrt(Math.max(0, 1 - Math.min(1, nz) ** 2))));
    });
  }
  for (const part of parts) {
    if (part.kind === 'point' && opts.trace !== false) continue;
    for (let t = part.t0; t < part.t1; t += STEP) {
      const t2 = Math.min(part.t1, t + STEP);
      const A = cam.project(P(t)), Bp = cam.project(P(t2));
      const rmm = part.r0 + (part.r1 - part.r0) * ((t - part.t0) / Math.max(1e-6, part.t1 - part.t0));
      const r = (rmm * cam.f) / A[2];
      const x0 = Math.floor(Math.min(A[0], Bp[0]) - r - 1), x1 = Math.ceil(Math.max(A[0], Bp[0]) + r + 1);
      const y0 = Math.floor(Math.min(A[1], Bp[1]) - r - 1), y1 = Math.ceil(Math.max(A[1], Bp[1]) + r + 1);
      const ex = Bp[0] - A[0], ey = Bp[1] - A[1], el2 = ex * ex + ey * ey || 1e-9, el = Math.sqrt(el2);
      for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
        const px = x + 0.5 - A[0], py = y + 0.5 - A[1];
        const u0 = (px * ex + py * ey) / el2;
        const u = u0 < 0 ? 0 : u0 > 1 ? 1 : u0;
        // am Eintritt in die Scheibe gerade abgeschnitten (kein runder Abschluss), sonst Kapsel
        const flat = part.flatStart && t === part.t0;
        const dx = px - (flat ? u0 : u) * ex, dy = py - (flat ? u0 : u) * ey, dist = Math.hypot(dx, dy);
        let a = Math.max(0, Math.min(1, r - dist + 0.5));
        if (flat) a *= Math.max(0, Math.min(1, 0.5 + u0 * el));
        if (a <= 0) continue;
        const side = (dx * -ey + dy * ex) / el / Math.max(0.5, r); // -1..1 quer zur Achse
        put(y * w + x, a, shadeColor(part.kind, opts, t, Math.max(-1, Math.min(1, side))));
      }
    }
  }
  // Flight: zwei sich kreuzende Flächen (4 Flügel), 4x4-Supersampling
  const ax = dir;
  let e1 = [ax[1], -ax[0], 0]; const l1 = Math.hypot(...e1) || 1; e1 = e1.map((v) => v / l1);
  const e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]];
  const phi = opts.flightRot ?? 0.4;
  const ft0 = (opts.pointVis ?? 26) + 81; // Flight beginnt 4 mm vor dem Schaftende
  const fc = opts.flightCol || [128, 62, 170];
  for (let k = 0; k < 4; k++) {
    const a = phi + (k * Math.PI) / 2, e = [0, 1, 2].map((i) => Math.cos(a) * e1[i] + Math.sin(a) * e2[i]);
    const poly = [];
    for (const [dt, hw] of FLIGHT.prof) { const Q = P(ft0 + dt); poly.push(cam.project([Q[0] + e[0] * hw, Q[1] + e[1] * hw, Q[2] + e[2] * hw])); }
    for (let i = FLIGHT.prof.length - 1; i >= 0; i--) poly.push(cam.project(P(ft0 + FLIGHT.prof[i][0])));
    // Helligkeit je nach Ausrichtung des Flügels zur Kamera
    const bright = 0.55 + 0.45 * Math.abs(Math.cos(a + 0.7));
    const c = [fc[0] * bright, fc[1] * bright, fc[2] * bright];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w - 1, Math.ceil(x1)); x++) {
      let inside = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const qx = x + (sx + 0.5) / 4, qy = y + (sy + 0.5) / 4;
        let c2 = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const yi = poly[i][1], yj = poly[j][1];
          if ((yi > qy) !== (yj > qy) && qx < ((poly[j][0] - poly[i][0]) * (qy - yi)) / (yj - yi) + poly[i][0]) c2 = !c2;
        }
        if (c2) inside++;
      }
      if (inside) put(y * w + x, Math.max(cov[y * w + x], (inside / 16) * 0.97), c);
    }
  }
  // Schatten auf der Scheibe (weich, wird mit dem Abstand zur Scheibe breiter)
  if (opts.shadow !== false) {
    const Ld = opts.lightDir || [0.15, 0.55, 1]; // Lichtrichtung (zur Wand hin)
    const sh = new Float32Array(w * h);
    const strength = opts.shadowStrength ?? 0.35;
    const fl0 = (opts.pointVis ?? 26) + 81;
    for (let t = 0.5; t < fl0 + 38; t += 1) {
      const X = P(t), k = -X[2] / Ld[2];
      const S = [X[0] + Ld[0] * k, X[1] + Ld[1] * k];
      const pv = opts.pointVis ?? 26;
      const rmm = t < pv ? (opts.pointR ?? 1) : t < pv + 51 ? 3.1 : t < pv + 85 ? 2.2 : 10;
      const soft = 0.6 + 0.07 * (-X[2]);
      const [u, v] = F.applyH(cam.Hb2i, S[0], S[1]);
      const pxPerMm = Math.hypot(...[0, 1].map((i) => F.applyH(cam.Hb2i, S[0] + 1, S[1])[i] - [u, v][i]));
      const R = (rmm + soft) * pxPerMm, Rin = Math.max(0, rmm - soft) * pxPerMm;
      for (let y = Math.max(0, Math.floor(v - R)); y <= Math.min(h - 1, Math.ceil(v + R)); y++) for (let x = Math.max(0, Math.floor(u - R)); x <= Math.min(w - 1, Math.ceil(u + R)); x++) {
        const d = Math.hypot(x + 0.5 - u, y + 0.5 - v);
        const a = d <= Rin ? 1 : d >= R ? 0 : (R - d) / Math.max(0.5, R - Rin);
        const i = y * w + x;
        const s = a * strength * (t < fl0 ? 1 : 0.6) * Math.max(0.35, 1 - (-X[2]) / 400);
        if (s > sh[i]) sh[i] = s;
      }
    }
    for (let i = 0; i < w * h; i++) if (sh[i]) { const f = 1 - sh[i]; img[i * 3] *= f; img[i * 3 + 1] *= f; img[i * 3 + 2] *= f; }
  }
  for (const i of touched) {
    const a = cov[i];
    img[i * 3] = img[i * 3] * (1 - a) + col[i * 3] * a;
    img[i * 3 + 1] = img[i * 3 + 1] * (1 - a) + col[i * 3 + 1] * a;
    img[i * 3 + 2] = img[i * 3 + 2] * (1 - a) + col[i * 3 + 2] * a;
  }
}

// Kamerabild: Unschärfe (Handy-Video), Erschütterung (Sub-Pixel-Verschiebung), Belichtungsschwankung, Rauschen
// Optik: 3x3-Weichzeichner + bilineare Sub-Pixel-Verschiebung (einmal je Bildinhalt)
function prepFrame(img, w, h, opts = {}) {
  const sx = opts.shift ? opts.shift[0] : 0, sy = opts.shift ? opts.shift[1] : 0, blur = opts.blur ?? 0.55;
  const kc = 1, ke = blur * 0.5, kd = blur * 0.25, ks = kc + 4 * ke + 4 * kd;
  const b = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : 0, y2 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0, x2 = x < w - 1 ? x + 1 : w - 1;
      for (let c = 0; c < 3; c++) {
        const A = (yy, xx) => img[(yy * w + xx) * 3 + c];
        b[(y * w + x) * 3 + c] = (kc * A(y, x) + ke * (A(y, x0) + A(y, x2) + A(y0, x) + A(y2, x)) + kd * (A(y0, x0) + A(y0, x2) + A(y2, x0) + A(y2, x2))) / ks;
      }
    }
  }
  if (opts.chroma420 !== false) subsampleChroma(b, w, h);
  if (!sx && !sy) return b;
  const out = new Float32Array(w * h * 3);
  const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
  const k00 = (1 - fx) * (1 - fy), k10 = fx * (1 - fy), k01 = (1 - fx) * fy, k11 = fx * fy;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X0 = Math.min(w - 1, Math.max(0, x - ix)), X1 = Math.min(w - 1, Math.max(0, x - ix - 1));
    const Y0 = Math.min(h - 1, Math.max(0, y - iy)), Y1 = Math.min(h - 1, Math.max(0, y - iy - 1));
    for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = k00 * b[(Y0 * w + X0) * 3 + c] + k10 * b[(Y0 * w + X1) * 3 + c] + k01 * b[(Y1 * w + X0) * 3 + c] + k11 * b[(Y1 * w + X1) * 3 + c];
  }
  return out;
}
// Handy-Video speichert Farbe nur in halber Auflösung (YUV 4:2:0): Farbe 2x2 mitteln (+ leicht weich), Helligkeit bleibt
function subsampleChroma(b, w, h) {
  const n = w * h, Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = b[i * 3], g = b[i * 3 + 1], bl = b[i * 3 + 2];
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * bl; U[i] = bl - Y[i]; V[i] = r - Y[i];
  }
  const w2 = w >> 1, h2 = h >> 1, U2 = new Float32Array(w2 * h2), V2 = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    const i = 2 * y * w + 2 * x;
    U2[y * w2 + x] = (U[i] + U[i + 1] + U[i + w] + U[i + w + 1]) / 4;
    V2[y * w2 + x] = (V[i] + V[i + 1] + V[i + w] + V[i + w + 1]) / 4;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // bilinear hochrechnen (Mittelpunkte der 2x2-Blöcke)
    let fx = (x - 0.5) / 2, fy = (y - 0.5) / 2;
    fx = Math.max(0, Math.min(w2 - 1.001, fx)); fy = Math.max(0, Math.min(h2 - 1.001, fy));
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, k = iy * w2 + ix;
    const L = (A) => (A[k] * (1 - ax) + A[k + 1] * ax) * (1 - ay) + (A[k + w2] * (1 - ax) + A[k + w2 + 1] * ax) * ay;
    const i = y * w + x, u = L(U2), v = L(V2), yy = Y[i];
    const r = yy + v, bl = yy + u, g = (yy - 0.299 * r - 0.114 * bl) / 0.587;
    b[i * 3] = r; b[i * 3 + 1] = g; b[i * 3 + 2] = bl;
  }
}

// Sensor: Belichtung/Farbstich + Rauschen (jedes Bild neu)
let NOISE_TAB = null;
function noiseFrame(prep, w, h, rnd, opts = {}) {
  const n = w * h * 3, noise = opts.noise ?? 3, gain = opts.gain ?? 1, t = opts.tint || [1, 1, 1];
  if (!NOISE_TAB || NOISE_TAB.length < n + 70001) { const r = mulberry(99); NOISE_TAB = new Float32Array(n + 70001); for (let i = 0; i < NOISE_TAB.length; i++) NOISE_TAB[i] = gauss(r); }
  const off = Math.floor(rnd() * 70000), st = 3 * (1 + Math.floor(rnd() * 3)); // Versatz + Schrittweite -> jedes Bild anderes Muster
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0, q = off; i < n; i += 3, j += 4) {
    out[j] = prep[i] * gain * t[0] + NOISE_TAB[q] * noise;
    out[j + 1] = prep[i + 1] * gain * t[1] + NOISE_TAB[q + 1] * noise;
    out[j + 2] = prep[i + 2] * gain * t[2] + NOISE_TAB[q + 2] * noise;
    out[j + 3] = 255;
    q += st; if (q >= n + 69000) q -= n;
  }
  return out;
}
function toFrame(img, w, h, rnd, opts = {}) { return noiseFrame(prepFrame(img, w, h, opts), w, h, rnd, opts); }

// Pfeil-Richtung: steckt leicht schräg (Flight meist etwas höher als die Spitze), zufällig je Wurf
function dartDir(rnd, opts = {}) {
  const pitch = ((opts.pitch ?? 12) + (rnd() - 0.5) * 2 * (opts.pitchVar ?? 10)) * Math.PI / 180; // Flight nach oben
  const yaw = (rnd() - 0.5) * 2 * (opts.yawVar ?? 10) * Math.PI / 180;
  const d = [Math.sin(yaw), -Math.sin(pitch), -Math.cos(pitch) * Math.cos(yaw)];
  const l = Math.hypot(...d);
  return d.map((v) => v / l);
}

module.exports = { COL, camera, renderBoard, drawDart, toFrame, prepFrame, noiseFrame, subsampleChroma, dartDir, mulberry, gauss, boardColor };
