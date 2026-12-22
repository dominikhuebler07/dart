// Findet die Dartscheibe selbst im Bild – über die roten und grünen Ringe (Double, Triple, Bull).
// Wird für die automatische Kalibrierung UND fürs laufende Nachführen benutzt, wenn die Kamera verrutscht.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root.Board || require('./board.js'));
  else root.BoardFinder = factory(root.Board);
})(typeof self !== 'undefined' ? self : this, function (Board) {
  // Kalibrierpunkte: äußerer Rand des Doppelrings mittig bei 20 (oben), 6 (rechts), 3 (unten), 11 (links)
  const CAL_DST = [[0, -170], [170, 0], [0, 170], [-170, 0]];

  // ---------- Homographie ----------
  function gauss(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      if (Math.abs(M[c][c]) < 1e-12) return null;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }
  function solveH(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = gauss(A, b);
    return h ? [...h, 1] : null;
  }
  function applyH(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }
  function invertH(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-15) return null;
    return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
  }

  // ---------- Farbkarten ----------
  // Rot-/Grün-Anteil pro Pixel, unabhängig von der Helligkeit (0..~0.8)
  // mode 0: Farben wie aufgenommen. 1: blasse Farben anheben (schwaches Licht, einfache Kamera).
  // 2: zusätzlich Weißabgleich (warmes/gelbes Zimmerlicht: Grün wirkt sonst gelb, die hellen Felder orange).
  function colorMaps(rgba, w, h, mode = 0) {
    const R = new Float32Array(w * h), G = new Float32Array(w * h);
    const [gr, gg, gb] = mode === 2 ? wbGains(rgba, w, h) : [1, 1, 1];
    const wb = gr !== 1 || gg !== 1 || gb !== 1;
    for (let i = 0, j = 0; i < w * h; i++, j += 4) {
      let r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
      if (wb) { r *= gr; g *= gg; b *= gb; }
      const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
      const k = 1 / (mx + 40);
      const dr = r - (g > b ? g : b), dg = g - (r > b ? r : b);
      R[i] = dr > 0 ? dr * k : 0;
      G[i] = dg > 0 ? dg * k : 0;
    }
    if (mode >= 1) boostMaps(R, G, w * h);
    return { R, G, w, h, mode };
  }
  // Weißabgleich: die hellsten Bildteile (Zahlen, helle Felder, Licht) sollen neutral grau sein
  function wbGains(rgba, w, h) {
    const n = w * h, step = Math.max(1, Math.floor(n / 40000));
    const hist = new Uint32Array(256);
    let tot = 0;
    for (let i = 0; i < n; i += step) { const j = i * 4; hist[(rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8]++; tot++; }
    let acc = 0, thr = 255;
    for (let k = 255; k >= 0; k--) { acc += hist[k]; if (acc >= tot * 0.08) { thr = k; break; } }
    let sr = 0, sg = 0, sb = 0, c = 0;
    for (let i = 0; i < n; i += step) {
      const j = i * 4, y = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
      if (y < thr || y >= 254) continue; // übersteuerte Pixel sagen nichts über die Lichtfarbe
      sr += rgba[j]; sg += rgba[j + 1]; sb += rgba[j + 2]; c++;
    }
    if (c < 50 || !sr || !sg || !sb) return [1, 1, 1];
    const m = (sr + sg + sb) / 3;
    const cl = (x) => Math.max(0.6, Math.min(1.7, x));
    return [cl(m / sr), cl(m / sg), cl(m / sb)];
  }
  // Blasse Farben anheben, bis die kräftigsten 0,5 % der Rot-/Grün-Werte normal stark sind (höchstens 2,2-fach)
  function boostMaps(R, G, n) {
    const step = Math.max(1, Math.floor(n / 60000));
    const top = (M) => {
      const hist = new Uint32Array(100);
      let c = 0;
      for (let i = 0; i < n; i += step) { hist[Math.min(99, (M[i] * 100) | 0)]++; c++; }
      let acc = 0;
      for (let k = 99; k >= 0; k--) { acc += hist[k]; if (acc >= c * 0.005) return (k + 0.5) / 100; }
      return 0;
    };
    const f = (x) => (x > 0.03 && x < 0.4 ? Math.min(2.2, 0.5 / x) : 1);
    const kr = f(top(R)), kg = f(top(G));
    if (kr > 1.02) for (let i = 0; i < n; i++) { const v = R[i] * kr; R[i] = v > 0.9 ? 0.9 : v; }
    if (kg > 1.02) for (let i = 0; i < n; i++) { const v = G[i] * kg; G[i] = v > 0.9 ? 0.9 : v; }
  }

  function boxBlur(src, w, h, r) {
    if (r <= 0) return src;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let s = 0;
      const o = y * w;
      for (let x = -r; x <= r; x++) s += src[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[o + x] = s / (2 * r + 1);
        s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = s / (2 * r + 1);
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }
  const blurMaps = (m, r) => ({ R: boxBlur(m.R, m.w, m.h, r), G: boxBlur(m.G, m.w, m.h, r), w: m.w, h: m.h });

  // ---------- Modell der Scheibe: Messpunkte mit erwarteter Farbe ----------
  // [x_mm, y_mm, Gewicht Rot, Gewicht Grün]
  const SAMPLES = (() => {
    const s = [];
    let pos = 0;
    const add = (r, a, wR, wG) => {
      const [x, y] = Board.polar(r, a);
      s.push(x, y, wR, wG);
      pos += Math.max(0, wR) + Math.max(0, wG);
    };
    for (let i = 0; i < 20; i++) {
      const red = i % 2 === 0; // 20, 18, 13 … haben rote Ringe
      for (const off of [-7, -4, 0, 4, 7]) {
        const a = i * 18 + off;
        for (const r of [163.5, 166, 168.5, 100.5, 103, 105.5]) add(r, a, red ? 1 : -1, red ? -1 : 1);
        for (const r of [158, 174, 95, 111, 60, 135]) add(r, a, -0.7, -0.7);
      }
    }
    for (let a = 0; a < 360; a += 45) { add(2.5, a, 1, -1); add(11, a, -1, 1); add(20, a, -0.7, -0.7); }
    return { data: new Float32Array(s), pos };
  })();

  function sample(map, w, h, x, y) {
    if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return 0;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (map[i] * (1 - fx) + map[i + 1] * fx) * (1 - fy) + (map[i + w] * (1 - fx) + map[i + w + 1] * fx) * fy;
  }

  // Wie gut passt die Scheibe (Board->Bild-Homographie in Pixeln) zu den Farben? ~0 = gar nicht, ~0.5+ = sehr gut
  function scoreH(maps, Hb2i) {
    const { R, G, w, h } = maps, d = SAMPLES.data;
    let s = 0;
    for (let k = 0; k < d.length; k += 4) {
      const x = d[k], y = d[k + 1];
      const den = Hb2i[6] * x + Hb2i[7] * y + Hb2i[8];
      if (den <= 0) return -1;
      const u = (Hb2i[0] * x + Hb2i[1] * y + Hb2i[2]) / den, v = (Hb2i[3] * x + Hb2i[4] * y + Hb2i[5]) / den;
      s += sample(R, w, h, u, v) * d[k + 2] + sample(G, w, h, u, v) * d[k + 3];
    }
    return s / SAMPLES.pos;
  }

  const ptsToH = (p) => solveH(CAL_DST, [[p[0], p[1]], [p[2], p[3]], [p[4], p[5]], [p[6], p[7]]]);
  function scorePts(maps, p) {
    const H = ptsToH(p);
    return H ? scoreH(maps, H) : -1;
  }

  // ---------- Nelder-Mead (maximiert f) ----------
  function nelderMead(f, x0, step, iters) {
    const n = x0.length;
    let S = [x0.slice()];
    for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step; S.push(x); }
    let F = S.map(f);
    for (let it = 0; it < iters; it++) {
      const idx = F.map((_, i) => i).sort((a, b) => F[b] - F[a]);
      S = idx.map((i) => S[i]); F = idx.map((i) => F[i]);
      const c = new Array(n).fill(0);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i][j] / n;
      const worst = S[n];
      const at = (t) => c.map((cj, j) => cj + t * (cj - worst[j]));
      const xr = at(1), fr = f(xr);
      if (fr > F[0]) {
        const xe = at(2), fe = f(xe);
        if (fe > fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; }
      } else if (fr > F[n - 1]) {
        S[n] = xr; F[n] = fr;
      } else {
        const xc = at(fr > F[n] ? 0.5 : -0.5), fc = f(xc);
        if (fc > Math.max(fr, F[n])) { S[n] = xc; F[n] = fc; }
        else {
          for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, j) => S[0][j] + 0.5 * (v - S[0][j])); F[i] = f(S[i]); }
        }
      }
      // Abbruch, wenn der Simplex sehr klein ist
      let spread = 0;
      for (let i = 1; i <= n; i++) for (let j = 0; j < n; j++) spread = Math.max(spread, Math.abs(S[i][j] - S[0][j]));
      if (spread < 0.05) break;
    }
    let b = 0;
    for (let i = 1; i <= n; i++) if (F[i] > F[b]) b = i;
    return { x: S[b], f: F[b] };
  }

  // ---------- Feinanpassung ----------
  const boardRadiusPx = (pts) => (Math.hypot(pts[0][0] - pts[2][0], pts[0][1] - pts[2][1]) + Math.hypot(pts[1][0] - pts[3][0], pts[1][1] - pts[3][1])) / 4;

  // Farbkarten in mehreren Unschärfe-Stufen (grob -> fein), zwischengespeichert pro Aufruf
  function pyramid(maps) {
    const cache = new Map();
    return (r) => {
      r = Math.max(1, Math.round(r));
      if (!cache.has(r)) cache.set(r, blurMaps(maps, r));
      return cache.get(r);
    };
  }

  // pts: 4 Bildpunkte (Pixel) der Kalibrierpunkte. search: Suchradius (Pixel) für eine grobe Verschiebung.
  function refine(maps, pts, opts = {}) {
    const lvl = opts.pyr || pyramid(maps);
    const R = boardRadiusPx(pts);
    const radii = opts.coarse ? [R / 12, R / 30, 1] : [Math.max(2, R / 35), 1];
    let p = pts.flat();
    const startScore = scorePts(lvl(1), p);
    if (opts.search) {
      const m = lvl(Math.max(2, R / 30));
      let best = { f: scorePts(m, p), dx: 0, dy: 0 };
      const st = Math.max(2, Math.round(opts.search / 12)), K = Math.ceil(opts.search / st);
      for (let iy = -K; iy <= K; iy++) for (let ix = -K; ix <= K; ix++) {
        const dx = ix * st, dy = iy * st;
        const f = scorePts(m, p.map((v, i) => v + (i % 2 ? dy : dx)));
        if (f > best.f) best = { f, dx, dy };
      }
      p = p.map((v, i) => v + (i % 2 ? best.dy : best.dx));
    }
    // nur grob vorsuchen, wenn die alte Lage nicht schon gut passt
    const skipCoarse = !opts.search && !opts.coarse && startScore > 0.3;
    let fine = null;
    for (const r of radii) {
      if (r > 1 && skipCoarse) continue;
      const m = lvl(r);
      fine = nelderMead((x) => scorePts(m, x), p, r > 1 ? Math.max(2, r * 1.2) : 1.5, 500);
      p = fine.x;
    }
    const again = nelderMead((x) => scorePts(lvl(1), x), p, 0.7, 400);
    if (again.f >= fine.f) fine = again;
    let out = [[fine.x[0], fine.x[1]], [fine.x[2], fine.x[3]], [fine.x[4], fine.x[5]], [fine.x[6], fine.x[7]]], quality = fine.f;
    let edge = null;
    if (opts.edges && quality >= 0.04) {
      const e = edgeRefine(maps, out);
      if (e) { out = e.pts; quality = scorePts(lvl(1), out.flat()); edge = { rms: e.rms, used: e.used }; }
    }
    return { pts: out, quality, startScore, edge };
  }

  // ---------- Feinanpassung über Kanten ----------
  // Die Farbpassung oben ist robust, aber nur auf ~1/2 Pixel genau (die Messpunkte liegen mitten in den Ringen).
  // Hier werden die Ränder der farbigen Ringe (Doppel, Triple, Bull) und die Grenzen rot|grün in den Ringen
  // sub-pixel-genau gesucht und die Homographie per Ausgleichsrechnung daran angepasst.
  // Rot-minus-Grün-Karte: rot > 0, grün < 0, schwarz/creme ~ 0 -> jede Ringkante ist ein Wechsel darin.
  function rgMap(maps) {
    if (maps.RG) return maps.RG;
    const m = blurMaps(maps, 1), n = maps.w * maps.h, out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = m.R[i] - m.G[i];
    maps.RG = out;
    return out;
  }
  function edgeRefine(maps, pts, opts = {}) {
    const { w, h } = maps, M = rgMap(maps);
    let H = solveH(CAL_DST, pts);
    if (!H) return null;
    // Mindest-Kontrast einer Kante: an die Farbstärke dieser Scheibe angepasst (blasse Farben, schwaches Licht)
    let cthr = 0.15;
    {
      const cs = [];
      for (let k = 0; k < 20; k++) for (const [r1, r0] of [[166, 158], [166, 176], [103, 95], [103, 111]]) {
        const a = k * 18, p1 = applyH(H, ...Board.polar(r1, a)), p0 = applyH(H, ...Board.polar(r0, a));
        cs.push(Math.abs(sample(M, w, h, p1[0], p1[1]) - sample(M, w, h, p0[0], p0[1])));
      }
      cs.sort((x, y) => x - y);
      cthr = Math.max(0.035, Math.min(0.15, 0.4 * cs[cs.length >> 1]));
    }
    const RINGS = [170, 162, 107, 99, 15.9, 6.35];
    const SS = [];
    for (let s = -2.6; s <= 2.61; s += 0.2) SS.push(s);
    let used = 0, rms = 0;
    for (let outer = 0; outer < 4; outer++) {
      const obs = [];
      // eine Kante messen: P(s) = Scheibenpunkt s mm quer zur Kante; liefert Bildpunkt auf der Kante + Normale
      const measure = (P) => {
        const v = [], uv = [];
        for (const s of SS) {
          const [x, y] = P(s), q = applyH(H, x, y);
          uv.push(q);
          v.push(sample(M, w, h, q[0], q[1]));
        }
        const n = v.length, a = v.slice(0, 7).sort((p, q) => p - q)[3], b = v.slice(n - 7).sort((p, q) => p - q)[3];
        if (Math.abs(a - b) < cthr) return null;
        const mid = (a + b) / 2;
        let best = null;
        for (let k = 0; k < n - 1; k++) {
          const d0 = v[k] - mid, d1 = v[k + 1] - mid;
          if ((d0 > 0) === (d1 > 0)) continue;
          const f = d0 / (d0 - d1), s = SS[k] + f * (SS[k + 1] - SS[k]);
          if (!best || Math.abs(s) < Math.abs(best.s)) best = { s, k, f };
        }
        if (!best || Math.abs(best.s) > 2) return null;
        const [x0, y0] = P(best.s - 0.5), [x1, y1] = P(best.s + 0.5);
        const A = applyH(H, x0, y0), B = applyH(H, x1, y1), C = applyH(H, ...P(best.s));
        const nl = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (!(nl > 0.2)) return null;
        return { I: C, n: [(B[0] - A[0]) / nl, (B[1] - A[1]) / nl] };
      };
      for (const r of RINGS) {
        const step = r < 20 ? 15 : 2;
        for (let a = step / 2; a < 360; a += step) {
          // nicht direkt an Segmentgrenzen (Drähte, Farbwechsel quer)
          if (r > 20 && Math.abs((((a - 9) % 18) + 18) % 18 - 9) > 7) continue;
          const m = measure((s) => Board.polar(r + s, a));
          if (m) obs.push({ B: Board.polar(r, a), ...m });
        }
      }
      for (let k = 0; k < 20; k++) {
        const b = 9 + 18 * k;
        for (const r of [164, 166, 168, 101, 103, 105]) {
          const m = measure((s) => Board.polar(r, b + (s / r) * (180 / Math.PI)));
          if (m) obs.push({ B: Board.polar(r, b), ...m });
        }
      }
      if (obs.length < 60) return null;
      // Gauss-Newton auf den 8 Parametern (Scheibenkoordinaten /170 skaliert), robust: Ausreißer weg
      const S = 170;
      let hp = [H[0] * S, H[1] * S, H[2], H[3] * S, H[4] * S, H[5], H[6] * S, H[7] * S].map((v) => v / H[8]);
      let keep = obs;
      for (let gn = 0; gn < 3; gn++) {
        const res = [], J = [];
        for (const o of keep) {
          const X = o.B[0] / S, Y = o.B[1] / S;
          const den = hp[6] * X + hp[7] * Y + 1, u = (hp[0] * X + hp[1] * Y + hp[2]) / den, vv = (hp[3] * X + hp[4] * Y + hp[5]) / den;
          const [nx, ny] = o.n;
          res.push(nx * (u - o.I[0]) + ny * (vv - o.I[1]));
          J.push([nx * X / den, nx * Y / den, nx / den, ny * X / den, ny * Y / den, ny / den, -(nx * u + ny * vv) * X / den, -(nx * u + ny * vv) * Y / den]);
        }
        // Ausreißer (Pfeile, Schmutz, Drähte) über den Median der Abweichungen
        const absr = res.map(Math.abs).sort((p, q) => p - q), med = absr[absr.length >> 1];
        const lim = Math.max([2.5, 1.5, 0.9, 0.6][outer] * (gn ? 1 : 1.3), 3.5 * 1.4826 * med);
        const A = Array.from({ length: 8 }, () => new Array(8).fill(0)), g = new Array(8).fill(0);
        let n = 0, ss = 0;
        for (let i = 0; i < res.length; i++) {
          if (Math.abs(res[i]) > lim) continue;
          n++; ss += res[i] * res[i];
          for (let r2 = 0; r2 < 8; r2++) { g[r2] -= J[i][r2] * res[i]; for (let c = 0; c < 8; c++) A[r2][c] += J[i][r2] * J[i][c]; }
        }
        if (n < 50) return null;
        for (let r2 = 0; r2 < 8; r2++) A[r2][r2] *= 1.0001;
        const d = gauss(A, g);
        if (!d) return null;
        hp = hp.map((v, i) => v + d[i]);
        used = n; rms = Math.sqrt(ss / n);
        if (Math.max(...d.map(Math.abs)) < 1e-4) break;
      }
      const Hn = [hp[0] / S, hp[1] / S, hp[2], hp[3] / S, hp[4] / S, hp[5], hp[6] / S, hp[7] / S, 1];
      const moveNow = Math.max(...CAL_DST.map(([x, y]) => { const p0 = applyH(H, x, y), p1 = applyH(Hn, x, y); return Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); }));
      H = Hn;
      if (moveNow < 0.02) break;
    }
    const out = CAL_DST.map(([x, y]) => applyH(H, x, y));
    // Sicherheitsnetz: nur kleine Korrekturen der Farbpassung übernehmen
    const shift = Math.max(...out.map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])));
    if (!(shift < (opts.maxShift || Math.max(3, boardRadiusPx(pts) / 60))) || !(rms < 1.2)) return null;
    return { pts: out, rms, used, shift };
  }

  // Die 20 so legen, dass sie im Bild oben ist (Drehung in 36°-Schritten ändert die Farbpassung nicht)
  function orientUp(pts) {
    const Hb2i = solveH(CAL_DST, pts), Hi2b = invertH(Hb2i);
    const c = applyH(Hb2i, 0, 0);
    const top = applyH(Hi2b, c[0], c[1] - 20);
    const k = Math.round(((Math.atan2(top[0], -top[1]) * 180) / Math.PI) / 36);
    if (!k) return pts;
    return CAL_DST.map((_, i) => applyH(Hb2i, ...Board.polar(170, i * 90 + k * 36)));
  }

  // ---------- Automatische Suche ohne Vorwissen ----------
  // opts.mode: Farbaufbereitung (siehe colorMaps), opts.thorough: bei schlechter Passung gründlich weitersuchen
  function autoFind(rgba, w, h, opts = {}) {
    const maps = colorMaps(rgba, w, h, opts.mode || 0);
    const lvl = pyramid(maps);
    const m1 = lvl(1);
    // 1) farbige Pixel sammeln und Ellipse schätzen (robust in mehreren Runden)
    let cx = w / 2, cy = h / 2, inv = null, cov = null, n = 0;
    for (let round = 0; round < 4; round++) {
      let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      n = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (m1.R[i] + m1.G[i] < 0.18) continue;
        if (inv) {
          const dx = x - cx, dy = y - cy;
          if ((inv[0] * dx * dx + 2 * inv[1] * dx * dy + inv[2] * dy * dy) / 2 > 2.1) continue; // > ~210 mm vom Zentrum
        }
        sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; n++;
      }
      if (n < 150) return null;
      cx = sx / n; cy = sy / n;
      cov = [sxx / n - cx * cx, sxy / n - cx * cy, syy / n - cy * cy];
      const det = cov[0] * cov[2] - cov[1] * cov[1];
      if (det <= 0) return null;
      inv = [cov[2] / det, -cov[1] / det, cov[0] / det];
    }
    // 2) Ellipse -> affine Abbildung (Kreis mit RMS-Radius ~145 mm der farbigen Ringe)
    const [a, b, c] = cov;
    const dt = Math.sqrt(Math.max(0, ((a - c) / 2) ** 2 + b * b));
    const l1 = (a + c) / 2 + dt, l2 = (a + c) / 2 - dt;
    if (l2 <= 0) return null;
    const ang = 0.5 * Math.atan2(2 * b, a - c);
    const v1 = [Math.cos(ang), Math.sin(ang)], v2 = [-Math.sin(ang), Math.cos(ang)];
    const s1 = Math.sqrt(2 * l1) / 145, s2 = Math.sqrt(2 * l2) / 145;
    const M = [
      s1 * v1[0] * v1[0] + s2 * v2[0] * v2[0], s1 * v1[0] * v1[1] + s2 * v2[0] * v2[1],
      s1 * v1[1] * v1[0] + s2 * v2[1] * v2[0], s1 * v1[1] * v1[1] + s2 * v2[1] * v2[1],
    ];
    const affine = (th) => {
      const co = Math.cos(th), si = Math.sin(th);
      return [M[0] * co + M[1] * si, -M[0] * si + M[1] * co, cx, M[2] * co + M[3] * si, -M[2] * si + M[3] * co, cy, 0, 0, 1];
    };
    const Rpx = Math.sqrt(2 * l1) * (170 / 145);
    // 3) Drehung über das Rot/Grün-Muster finden (wiederholt sich alle 36°) – mehrere Kandidaten
    const mc = lvl(Rpx / 12);
    const scores = [];
    for (let d = 0; d < 36; d += 1.5) scores.push({ d, f: scoreH(mc, affine((d * Math.PI) / 180)) });
    scores.sort((x, y) => y.f - x.f);
    const cands = [];
    for (const sc of scores) {
      if (cands.every((q) => Math.abs(((sc.d - q.d + 54) % 36) - 18) > 5)) cands.push(sc);
      if (cands.length >= 5) break;
    }
    let best = null;
    const tryCands = (list, scales, K) => {
     for (const cand of list) {
      const H0 = affine((cand.d * Math.PI) / 180);
      // grobe Vorsuche über Größe und Verschiebung (Perspektive verzerrt die Ellipsen-Schätzung)
      let H = H0, bf = scoreH(mc, H0);
      const st = Rpx / 16;
      for (const k of scales) for (let iy = -K; iy <= K; iy++) for (let ix = -K; ix <= K; ix++) {
        const Hk = [H0[0] * k, H0[1] * k, H0[2] + ix * st, H0[3] * k, H0[4] * k, H0[5] + iy * st, 0, 0, 1];
        const f = scoreH(mc, Hk);
        if (f > bf) { bf = f; H = Hk; }
      }
      for (const Hs of H === H0 ? [H0] : [H0, H]) {
        const r = refine(maps, CAL_DST.map(([x, y]) => applyH(Hs, x, y)), { pyr: lvl, coarse: true });
        if (!best || r.quality > best.quality) best = r;
        if (best.quality > 0.35) break;
      }
      if (best.quality > 0.35) break;
     }
    };
    tryCands(cands, [0.76, 0.84, 0.92, 1, 1.09, 1.18, 1.28], 4);
    // schlecht gepasst (z. B. sehr flacher Blickwinkel)? Gründlicher suchen: alle Drehlagen, mehr Größen/Verschiebungen
    if (best.quality < 0.3 && opts.thorough !== false) {
      const all = [];
      for (let d = 0; d < 36; d += 3) all.push({ d });
      tryCands(all, [0.7, 0.78, 0.86, 0.94, 1.02, 1.1, 1.2, 1.32, 1.45], 6);
    }
    if (best.quality >= 0.2) {
      const e = edgeRefine(maps, best.pts);
      if (e) { best.pts = e.pts; best.edge = { rms: e.rms, used: e.used }; best.quality = scorePts(m1, best.pts.flat()); }
    }
    best.pts = orientUp(best.pts);
    best.mode = opts.mode || 0;
    return best;
  }

  // Robuste Suche: erst schnell mit den Farben wie aufgenommen, dann mit angehobenen Farben, dann mit Weißabgleich.
  // Nur wenn keine Variante gut passt, wird (mit der besten Variante) gründlich gesucht – das kostet am meisten Zeit.
  function findBoardOld(rgba, w, h) {
    let best = null;
    for (const mode of [0, 1, 2]) {
      const r = autoFind(rgba, w, h, { mode, thorough: false });
      if (r && (!best || r.quality > best.quality)) best = r;
      if (best && best.quality >= 0.3) return best;
    }
    if (!best || best.quality < 0.06) return best; // keine Spur einer Scheibe: gründliches Suchen spart man sich
    const r = autoFind(rgba, w, h, { mode: best.mode, thorough: true });
    return r && r.quality > best.quality ? r : best;
  }


  // =====================================================================================================
  // Scheibensuche 3.0 (ab DartScan 3.0)
  // Die alte Suche nahm alle roten/grünen Pixel im Bild als Scheibe an – ein roter Catchring, ein Holzkabinett,
  // eine farbige Wand oder Poster zogen sie weg (im Prüfstand mit echten Räumen nur 20 % gefunden, 2–5 s).
  // Neu, in drei Stufen (im Prüfstand: 99 % gefunden, 0 % falsch, ~0,2 s):
  //  1. Mitte finden OHNE Farben: Die 20 Segmentgrenzen sind Geraden durch die Mitte – auch schräg von der Seite
  //     (eine Perspektive erhält Geraden). Jede Kante im Bild stimmt entlang ihrer Richtung ab; die Mitte bekommt
  //     die meisten Stimmen.
  //  2. Ringe vermessen: Auf Strahlen von der Mitte aus Triple- und Doppelring suchen (gleiche Farbe, Abstand ~0,62,
  //     dazwischen und außen farblos) -> Ellipse des Doppelrings (robust, RANSAC).
  //  3. Drehung über das Rot/Grün-Muster, einpassen (klein), dann in voller Auflösung nur im Ausschnitt um die
  //     Scheibe fein einpassen (Ringkanten). Prüfung ohne Farben: Schwarz/Creme wechseln an allen 20 Grenzen.
  //  Ersatz, wenn keine Ellipse gelingt (sehr blasse Farben, sehr dunkel): Größe/Neigung/Drehung um die Mitte über
  //  das Schwarz/Creme-Muster durchprobieren.
  // =====================================================================================================
  function mulberry(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  // Bild verkleinern (Mittelwert über die Fläche). Pixelmitte X im kleinen Bild = (X + 0,5) * sx - 0,5 im großen.
  function downscale(rgba, w, h, maxSide) {
    const s = Math.max(1, Math.max(w, h) / maxSide);
    if (s <= 1.001) return { rgba, w, h, sx: 1, sy: 1 };
    const W = Math.max(1, Math.round(w / s)), H = Math.max(1, Math.round(h / s)), sx = w / W, sy = h / H;
    const out = new Uint8ClampedArray(W * H * 4);
    for (let Y = 0; Y < H; Y++) {
      const y0 = Math.floor(Y * sy), y1 = Math.max(y0 + 1, Math.floor((Y + 1) * sy));
      for (let X = 0; X < W; X++) {
        const x0 = Math.floor(X * sx), x1 = Math.max(x0 + 1, Math.floor((X + 1) * sx));
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = y0; y < y1; y++) for (let x = x0, j = (y * w + x0) * 4; x < x1; x++, j += 4) { r += rgba[j]; g += rgba[j + 1]; b += rgba[j + 2]; n++; }
        const o = (Y * W + X) * 4;
        out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
      }
    }
    return { rgba: out, w: W, h: H, sx, sy };
  }
  function luma(rgba, w, h) {
    const Y = new Float32Array(w * h);
    for (let i = 0, j = 0; i < w * h; i++, j += 4) Y[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    return Y;
  }
  function cropRGBA(rgba, w, h, x0, y0, cw, ch) {
    const out = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) out.set(rgba.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + cw) * 4), y * cw * 4);
    return out;
  }
  // 1) Abstimmung: jede kräftige Kante stimmt entlang ihrer Richtung (Tangente) ab
  function centerVotes(Y, w, h, D) {
    const n = w * h, gx = new Float32Array(n), gy = new Float32Array(n), mg = new Float32Array(n);
    const hist = new Uint32Array(512);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = Y[i - w - 1], b = Y[i - w], c = Y[i - w + 1], d = Y[i - 1], f = Y[i + 1], g = Y[i + w - 1], k = Y[i + w], l = Y[i + w + 1];
      const X = c + 2 * f + l - a - 2 * d - g, Yy = g + 2 * k + l - a - 2 * b - c;
      gx[i] = X; gy[i] = Yy; const m = Math.sqrt(X * X + Yy * Yy); mg[i] = m; hist[m < 511 ? m | 0 : 511]++;
    }
    let acc = 0, thr = 511;
    for (let k = 511; k >= 0; k--) { acc += hist[k]; if (acc >= n * 0.12) { thr = k; break; } }
    thr = Math.max(thr, 20);
    const A = new Float32Array(n);
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, m = mg[i];
      if (m < thr) continue;
      const tx = -gy[i] / m, ty = gx[i] / m;
      for (const sg of [1, -1]) {
        for (let s = 3; s <= D; s++) {
          const px = Math.round(x + sg * tx * s), py = Math.round(y + sg * ty * s);
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          A[py * w + px] += 1;
        }
      }
    }
    return A;
  }
  function peaks(A, w, h, K, rad) {
    const B = boxBlur(A, w, h, 2);
    const out = [];
    const used = new Uint8Array(w * h);
    for (let k = 0; k < K; k++) {
      let bi = -1, bv = 0;
      for (let i = 0; i < w * h; i++) if (!used[i] && B[i] > bv) { bv = B[i]; bi = i; }
      if (bi < 0) break;
      const x = bi % w, y = (bi / w) | 0;
      out.push({ x, y, v: bv });
      for (let yy = Math.max(0, y - rad); yy <= Math.min(h - 1, y + rad); yy++) for (let xx = Math.max(0, x - rad); xx <= Math.min(w - 1, x + rad); xx++) if ((xx - x) ** 2 + (yy - y) ** 2 <= rad * rad) used[yy * w + xx] = 1;
    }
    return out;
  }
  // 2) Strahlen: zwei farbige Bänder gleicher Farbe (Triple, Doppel) im Verhältnis ~0,62, dazwischen und außen farblos
  function rayPoints(maps, cx, cy, NA = 96, thr = 0.018) {
    const { R, G, w, h } = maps;
    const rmax = Math.max(w, h) * 0.62, st = 0.5;
    const N = Math.floor(rmax / st);
    const C = new Float32Array(N), Dd = new Float32Array(N), P = new Float64Array(N + 1);
    const out = [];
    for (let k = 0; k < NA; k++) {
      const th = ((k + 0.5) * 2 * Math.PI) / NA, dx = Math.cos(th), dy = Math.sin(th);
      let n = 0;
      for (; n < N; n++) {
        const x = cx + dx * n * st, y = cy + dy * n * st;
        if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) break;
        const r = sample(R, w, h, x, y), g = sample(G, w, h, x, y);
        C[n] = r + g; Dd[n] = r - g;
      }
      if (n < 16) continue;
      for (let i = 0; i < n; i++) P[i + 1] = P[i] + C[i];
      const mean = (a, b) => { a = Math.max(0, Math.floor(a)); b = Math.min(n - 1, Math.ceil(b)); return b >= a ? (P[b + 1] - P[a]) / (b - a + 1) : 0; };
      const cand = [];
      for (let i2 = 12; i2 < n / 1.12; i2++) {
        const sg = Dd[i2] >= 0 ? 1 : -1, p2 = sg * Dd[i2];
        if (p2 < thr) continue;
        const dlt = Math.max(1, Math.round(0.035 * i2));
        let isMax = true;
        for (let j = i2 - dlt; j <= i2 + dlt && isMax; j++) if (j !== i2 && j >= 0 && j < n && sg * Dd[j] > p2) isMax = false;
        if (!isMax) continue;
        let p1 = -1, j1 = -1;
        for (let j = Math.floor(0.55 * i2); j <= Math.ceil(0.7 * i2); j++) if (sg * Dd[j] > p1) { p1 = sg * Dd[j]; j1 = j; }
        if (p1 < thr) continue;
        const gapIn = mean(0.74 * i2, 0.9 * i2), gapIn2 = mean(0.2 * i2, 0.5 * i2), gapOut = mean(1.08 * i2, 1.24 * i2);
        const S = Math.min(p1, p2) - Math.max(gapIn, gapOut, gapIn2 * 0.8);
        if (S >= thr) cand.push({ S, i2 });
      }
      if (!cand.length) continue;
      cand.sort((a, b) => b.S - a.S);
      const keep = [];
      for (const c of cand) { if (keep.every((q) => Math.abs(q.i2 - c.i2) > 0.08 * q.i2)) keep.push(c); if (keep.length >= 3) break; }
      out.push({ k, c: keep.map((c) => ({ x: dx * c.i2 * st, y: dy * c.i2 * st, r: c.i2 * st, S: c.S })) });
    }
    return out;
  }
  // Kegelschnitt A x² + B xy + C y² + D x + E y = 1 (Punkte relativ zur vermuteten Mitte)
  function conicLS(P) {
    const M = Array.from({ length: 5 }, () => new Array(5).fill(0)), v = new Array(5).fill(0);
    for (const { x, y } of P) {
      const row = [x * x, x * y, y * y, x, y];
      for (let a = 0; a < 5; a++) { v[a] += row[a]; for (let b = 0; b < 5; b++) M[a][b] += row[a] * row[b]; }
    }
    return gauss(M, v);
  }
  function conicResid(q, p) {
    const [A, B, C, D, E] = q, { x, y } = p;
    const f = A * x * x + B * x * y + C * y * y + D * x + E * y - 1;
    return Math.abs(f) / (Math.hypot(2 * A * x + B * y + D, B * x + 2 * C * y + E) + 1e-9);
  }
  function ellipseFromConic(q) {
    const [A, B, C, D, E] = q;
    if (B * B - 4 * A * C >= 0) return null;
    const det = 4 * A * C - B * B;
    const x0 = (B * E - 2 * C * D) / det, y0 = (B * D - 2 * A * E) / det;
    const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 - 1;
    const tr = A + C, dd = Math.sqrt(Math.max(0, ((A - C) / 2) ** 2 + (B / 2) ** 2));
    const l1 = tr / 2 + dd, l2 = tr / 2 - dd;
    if (!(-F0 / l1 > 0 && -F0 / l2 > 0)) return null;
    return { x0, y0, a1: Math.sqrt(-F0 / l1), a2: Math.sqrt(-F0 / l2), ang: 0.5 * Math.atan2(B, A - C) };
  }
  function fitEllipse(raysIn, rnd, multi) {
    const rays = multi ? raysIn : raysIn.map((r) => ({ ...r, c: r.c.slice(0, 1) }));
    const n = rays.length;
    if (n < 12) return null;
    let bestIn = 0, bestQ = null;
    for (let it = 0; it < (multi ? 400 : 260); it++) {
      const s = new Set(); while (s.size < 5) s.add(Math.floor(rnd() * n));
      const P = [...s].map((i) => { const c = rays[i].c; return c[rnd() < 0.6 ? 0 : Math.floor(rnd() * c.length)]; });
      const q = conicLS(P);
      if (!q) continue;
      const e = ellipseFromConic(q);
      if (!e || Math.max(e.a1, e.a2) > 4 * Math.min(e.a1, e.a2)) continue;
      const tol = Math.max(1.2, 0.035 * Math.sqrt(e.a1 * e.a2));
      let inl = 0;
      for (const r of rays) if (r.c.some((c) => conicResid(q, c) < tol)) inl++;
      if (inl > bestIn) { bestIn = inl; bestQ = q; }
    }
    if (!bestQ || bestIn < Math.max(10, n * 0.3)) return null;
    let q = bestQ, used = [];
    for (let pass = 0; pass < 2; pass++) {
      const e0 = ellipseFromConic(q); if (!e0) return null;
      const tol = Math.max(1.2, 0.035 * Math.sqrt(e0.a1 * e0.a2));
      used = [];
      for (const r of rays) {
        let bc = null, bd = Infinity;
        for (const c of r.c) { const d = conicResid(q, c); if (d < bd) { bd = d; bc = c; } }
        if (bd < tol) used.push(bc);
      }
      const q2 = used.length >= 5 ? conicLS(used) : null;
      if (q2 && ellipseFromConic(q2)) q = q2;
    }
    const e = ellipseFromConic(q);
    return e ? { ...e, inliers: used.length, n } : null;
  }
  // Doppelring-Ellipse (Mitte des Rings, 166 mm) -> Scheibe (mm) -> Bild, gedreht um th Grad
  function affineFromEllipse(e, cx, cy, thDeg) {
    const ca = Math.cos(e.ang), sa = Math.sin(e.ang);
    const S00 = e.a1 * ca * ca + e.a2 * sa * sa, S01 = (e.a1 - e.a2) * ca * sa, S11 = e.a1 * sa * sa + e.a2 * ca * ca;
    const t = (thDeg * Math.PI) / 180, ct = Math.cos(t), st = Math.sin(t), k = 1 / 166;
    return [(S00 * ct + S01 * st) * k, (-S00 * st + S01 * ct) * k, cx + e.x0, (S01 * ct + S11 * st) * k, (-S01 * st + S11 * ct) * k, cy + e.y0, 0, 0, 1];
  }
  // Prüfung ohne Farben: Schwarz/Creme wechseln an allen 20 Segmentgrenzen (Single-Felder innen und außen).
  // ~0,5–0,65 für ein richtig liegendes Raster, ~0 für ein falsches (auch bei blassen Farben und wenig Licht).
  function structScore(Y, w, h, Hb2i) {
    if (!Hb2i) return 0;
    const at = (bx, by) => {
      const den = Hb2i[6] * bx + Hb2i[7] * by + Hb2i[8];
      if (den <= 0) return null;
      const x = (Hb2i[0] * bx + Hb2i[1] * by + Hb2i[2]) / den, y = (Hb2i[3] * bx + Hb2i[4] * by + Hb2i[5]) / den;
      if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return null;
      return sample(Y, w, h, x, y);
    };
    const vals = [], a = Math.PI / 180;
    for (let k = 0; k < 20; k++) {
      const cs = [];
      for (const r of [40, 60, 80, 125, 145]) {
        const y1 = at(r * Math.sin(k * 18 * a), -r * Math.cos(k * 18 * a)), y2 = at(r * Math.sin((k + 1) * 18 * a), -r * Math.cos((k + 1) * 18 * a));
        if (y1 == null || y2 == null) continue;
        cs.push(((k % 2 ? -1 : 1) * (y2 - y1)) / (y1 + y2 + 30));
      }
      if (cs.length >= 3) { cs.sort((p, q) => p - q); vals.push(cs[cs.length >> 1]); }
    }
    if (vals.length < 10) return 0;
    return vals.reduce((p, q) => p + Math.max(-1, Math.min(1, q)), 0) / vals.length;
  }
  function affineParams(cx, cy, R, ratio, ea, rot) {
    return affineFromEllipse({ x0: 0, y0: 0, a1: R * (166 / 170), a2: R * ratio * (166 / 170), ang: (ea * Math.PI) / 180 }, cx, cy, rot);
  }
  const ptsOf = (p) => [[p[0], p[1]], [p[2], p[3]], [p[4], p[5]], [p[6], p[7]]];
  // Ersatz ohne Farben: um eine Mitte Größe, Neigung und Drehung durchprobieren (Schwarz/Creme-Muster)
  function structSearch(Y, w, h, c, mapsOpt, Rrange) {
    let best = null;
    const R0 = Rrange ? Rrange[0] : 14, R1 = Rrange ? Rrange[1] : 0.5 * Math.max(w, h);
    for (let R = R0; R <= R1; R *= 1.1) {
      for (const ratio of [1, 0.86, 0.72, 0.58, 0.45]) {
        for (let ea = 0; ea < 180; ea += ratio === 1 ? 180 : 22.5) {
          for (let rot = 0; rot < 36; rot += 2) {
            const st = structScore(Y, w, h, affineParams(c.x, c.y, R, ratio, ea, rot));
            if (!best || st > best.st) best = { st, R, ratio, ea, rot };
          }
        }
      }
    }
    if (!best || best.st < 0.2) return null;
    const H0 = affineParams(c.x, c.y, best.R, best.ratio, best.ea, best.rot);
    const p0 = CAL_DST.map(([x, y]) => applyH(H0, x, y)).flat();
    const f = (p) => { const H = solveH(CAL_DST, ptsOf(p)); return H ? structScore(Y, w, h, H) + (mapsOpt ? scoreH(mapsOpt, H) : 0) : -1; };
    const nm = nelderMead(f, p0, Math.max(1, best.R / 25), 600);
    const pts = ptsOf(nm.x);
    return { pts, st: structScore(Y, w, h, solveH(CAL_DST, pts)) };
  }

  // Ergebnis auf das große Bild übertragen und dort nur im Ausschnitt um die Scheibe fein einpassen
  // (Farbe + Ringkanten). Greifen die Kanten nicht (warmes Licht: cremefarbene Felder wirken orange), zusätzlich mit
  // Weißabgleich versuchen. Übernommen wird nur, was das Schwarz/Creme-Muster nicht verschlechtert.
  function finishFull(rgba, w, h, best) {
    const sm = best.sm;
    const start = best.pts.map(([x, y]) => [(x + 0.5) * sm.sx - 0.5, (y + 0.5) * sm.sy - 0.5]);
    const Hb = solveH(CAL_DST, start);
    if (!Hb) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let a = 0; a < 360; a += 10) { const [x, y] = applyH(Hb, ...Board.polar(240, a)); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    x0 = Math.max(0, Math.floor(x0) - 4); y0 = Math.max(0, Math.floor(y0) - 4); x1 = Math.min(w, Math.ceil(x1) + 4); y1 = Math.min(h, Math.ceil(y1) + 4);
    const cw = x1 - x0, ch = y1 - y0;
    if (!(cw > 20 && ch > 20)) return { pts: start, quality: best.quality, st: best.st, edge: null, mode: best.mode };
    const crop = cropRGBA(rgba, w, h, x0, y0, cw, ch);
    const Yc = luma(crop, cw, ch);
    const local = start.map(([x, y]) => [x - x0, y - y0]);
    const stStart = structScore(Yc, cw, ch, solveH(CAL_DST, local));
    let out = null;
    for (const mode of [best.mode, 2].filter((m, i, a) => a.indexOf(m) === i)) {
      const maps = colorMaps(crop, cw, ch, mode);
      const r = refine(maps, local, { edges: true });
      const st = structScore(Yc, cw, ch, solveH(CAL_DST, r.pts));
      const c = { pts: r.pts, quality: r.quality, st, edge: r.edge, mode, maps };
      const fine = st >= stStart - 0.03 || r.quality >= 0.15;
      if (fine && (!out || (c.edge && !out.edge) || (c.edge && out.edge && c.edge.rms < out.edge.rms - 0.05))) out = c;
      if (out && out.edge) break;
    }
    if (!out) { const maps = colorMaps(crop, cw, ch, best.mode); out = { pts: local, quality: scorePts(maps, local.flat()), st: stStart, edge: null, mode: best.mode }; }
    return { pts: out.pts.map(([x, y]) => [x + x0, y + y0]), quality: out.quality, st: out.st, edge: out.edge, mode: out.mode };
  }

  // Hauptfunktion. opts.hint: [x, y] (Pixel) – hier wurde auf die Mitte getippt.
  // opts.prior: 4 Kalibrierpunkte (Pixel) der letzten Kalibrierung – wird zuerst geprüft (schnell).
  // Liefert { pts, quality (Farbe), st (Schwarz/Creme), sure, mode, how, ms } oder null.
  function findBoard(rgba, w, h, opts = {}) {
    const t0 = Date.now();
    const rnd = mulberry(7);
    let best = null;
    const consider = (r) => { if (r && (!best || r.total > best.total)) best = r; };
    const good = () => best && (best.st >= 0.3 || (best.quality >= 0.12 && best.st >= 0.15));
    for (const maxSide of [480, 800]) {
      if (maxSide > 480 && (Math.max(w, h) <= 560 || good())) break;
      const sm = downscale(rgba, w, h, maxSide);
      const Y = luma(sm.rgba, sm.w, sm.h);
      const mapsBy = {};
      const getMaps = (mode) => mapsBy[mode] || (mapsBy[mode] = (() => { const m = colorMaps(sm.rgba, sm.w, sm.h, mode); return { m, m1: blurMaps(m, 1) }; })());
      const toS = ([x, y]) => [(x + 0.5) / sm.sx - 0.5, (y + 0.5) / sm.sy - 0.5];
      // a) letzte Kalibrierung prüfen: passt sie (evtl. leicht verschoben)?
      if (opts.prior && maxSide === 480) {
        const pS = opts.prior.map(toS);
        const Rp = boardRadiusPx(pS);
        for (const mode of [opts.mode || 0, 0, 2, 1].filter((m, i, a) => a.indexOf(m) === i)) {
          const r = refine(getMaps(mode).m, pS, { search: Math.max(3, Rp / 8) });
          const st = structScore(Y, sm.w, sm.h, solveH(CAL_DST, r.pts));
          consider({ ...r, st, total: r.quality + 0.5 * st, mode, sm, how: 'vorher' });
          if (good()) break;
        }
        if (good()) break;
      }
      // b) Kandidaten für die Mitte
      const D = Math.round(0.22 * (sm.w + sm.h) / 2);
      let cands = peaks(centerVotes(Y, sm.w, sm.h, D), sm.w, sm.h, 5, Math.max(3, Math.round(0.08 * Math.min(sm.w, sm.h))));
      if (opts.hint) {
        const [hx, hy] = toS(opts.hint);
        const near = cands.filter((c) => Math.hypot(c.x - hx, c.y - hy) < 0.12 * Math.max(sm.w, sm.h));
        cands = [...near, { x: hx, y: hy, v: 0 }];
      }
      // c) Ellipsen sammeln (günstig), stärkste zuerst einpassen
      const ells = [];
      for (const c of cands.slice(0, 4)) {
        for (const mode of [0, 2, 1]) {
          const rp = rayPoints(getMaps(mode).m1, c.x, c.y);
          const e = rp.length >= 12 ? fitEllipse(rp, rnd) : null;
          if (e) ells.push({ e, c, mode, score: e.inliers * Math.min(1, e.inliers / (0.6 * e.n + 1)) });
          if (e && e.inliers >= 36 && e.inliers >= 0.6 * e.n) break;
          const em = rp.length >= 12 ? fitEllipse(rp, rnd, true) : null;
          if (em) ells.push({ e: em, c, mode, score: 0.8 * em.inliers * Math.min(1, em.inliers / (0.6 * em.n + 1)) });
        }
        if (ells.some((x) => x.c === c && x.e.inliers >= 48 && x.e.inliers >= 0.7 * x.e.n)) break;
        if (opts.budget && Date.now() - t0 > opts.budget) break;
      }
      ells.sort((a, b) => b.score - a.score);
      for (const it of ells.slice(0, 4)) {
        const { e, c, mode } = it, maps = getMaps(mode).m;
        const mc = blurMaps(maps, Math.max(1, Math.round(Math.min(e.a1, e.a2) / 14)));
        const sc = [];
        for (let d = 0; d < 36; d += 1) sc.push({ d, f: scoreH(mc, affineFromEllipse(e, c.x, c.y, d)) });
        sc.sort((a, b) => b.f - a.f);
        const rots = [sc[0]];
        const alt = sc.find((s) => Math.abs(((s.d - sc[0].d + 54) % 36) - 18) > 6);
        if (alt && alt.f > sc[0].f * 0.8) rots.push(alt);
        for (const r of rots) {
          const H0 = affineFromEllipse(e, c.x, c.y, r.d);
          const ref = refine(maps, CAL_DST.map(([x, y]) => applyH(H0, x, y)), { coarse: true });
          const st = structScore(Y, sm.w, sm.h, solveH(CAL_DST, ref.pts));
          consider({ ...ref, st, total: ref.quality + 0.5 * st, mode, sm, inl: e.inliers, rays: e.n, how: 'ringe' });
        }
        if (best && best.quality >= 0.1 && best.st >= 0.15 && best.inl >= 24) break;
      }
      if (good()) break;
      // d) Ersatz ohne Farben
      for (const c of cands.slice(0, 2)) {
        if (opts.budget && Date.now() - t0 > opts.budget * 1.5) break;
        const ss = structSearch(Y, sm.w, sm.h, c, blurMaps(getMaps(1).m, 1));
        if (!ss) continue;
        const q = scorePts(getMaps(0).m, ss.pts.flat());
        consider({ pts: ss.pts, quality: q, st: ss.st, total: q + 0.5 * ss.st, mode: 0, sm, how: 'muster' });
        if (best.st >= 0.35) break;
      }
      if (good()) break;
    }
    if (!best) return null;
    const fin = finishFull(rgba, w, h, best);
    if (!fin) return null;
    const pts = orientUp(fin.pts);
    const sure = fin.st >= 0.3 || (fin.quality >= 0.12 && fin.st >= 0.15);
    return { pts, quality: fin.quality, st: fin.st, sure, mode: fin.mode, how: best.how, edge: fin.edge, ms: Date.now() - t0 };
  }
  // Die 20 liegt woanders: Nutzer tippt auf das richtige Feld -> neu ausrichten
  function reorient(pts, tap) {
    const Hi2b = solveH(pts, CAL_DST), Hb2i = solveH(CAL_DST, pts);
    const [bx, by] = applyH(Hi2b, tap[0], tap[1]);
    let deg = (Math.atan2(bx, -by) * 180) / Math.PI;
    const k = Math.round(deg / 18);
    return CAL_DST.map((_, i) => applyH(Hb2i, ...Board.polar(170, i * 90 + k * 18)));
  }

  // Graubild an die neue Kameralage anpassen (Bildpunkt neu -> Scheibe -> Bildpunkt alt)
  // Hnew_i2b / Hold_b2i arbeiten in normierten Koordinaten (0..1)
  // Liefert das umgerechnete Bild; out.invalid markiert Pixel, die die alte Aufnahme nicht gesehen hat
  function warpGray(src, w, h, Hnew_i2b, Hold_b2i) {
    const out = new Uint8Array(w * h);
    const invalid = new Uint8Array(w * h);
    out.invalid = invalid;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [bx, by] = applyH(Hnew_i2b, (x + 0.5) / w, (y + 0.5) / h);
      const [u, v] = applyH(Hold_b2i, bx, by);
      let sx = u * w - 0.5, sy = v * h - 0.5;
      if (sx < 2 || sy < 2 || sx > w - 3 || sy > h - 3) invalid[y * w + x] = 1;
      sx = Math.min(w - 1.001, Math.max(0, sx)); sy = Math.min(h - 1.001, Math.max(0, sy));
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, i = y0 * w + x0;
      out[y * w + x] = (src[i] * (1 - fx) + src[i + 1] * fx) * (1 - fy) + (src[i + w] * (1 - fx) + src[i + w + 1] * fx) * fy;
    }
    return out;
  }

  // ---------- Kameraposition aus der Homographie schätzen ----------
  // Hb2i: Scheibe (mm) -> Bild (Pixel), w/h: Bildgröße. Annahme: quadratische Pixel, Bildmitte = optische Achse.
  // Liefert ein Modell, mit dem man 3D-Punkte vor der Scheibe (z.B. das Ende eines Pfeils) ins Bild projizieren kann.
  // pp: Bildmitte der Kamera (optische Achse) in Pixeln – bei Zoom-Ausschnitten NICHT die Mitte des Ausschnitts!
  // fGuess: erwartete Brennweite in Pixeln (Fallback, wenn sie sich aus der Perspektive nicht sicher schätzen lässt)
  function cameraFromH(Hb2i, w, h, pp, fGuess) {
    const cx = pp ? pp[0] : w / 2, cy = pp ? pp[1] : h / 2;
    const S = [1, 0, -cx, 0, 1, -cy, 0, 0, 1];
    const M = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      let v = 0;
      for (let k = 0; k < 3; k++) v += S[r * 3 + k] * Hb2i[k * 3 + c];
      M.push(v);
    }
    const h1 = [M[0], M[3], M[6]], h2 = [M[1], M[4], M[7]], h3 = [M[2], M[5], M[8]];
    const cands = [];
    const fa = -(h1[0] * h2[0] + h1[1] * h2[1]) / (h1[2] * h2[2]);
    if (Number.isFinite(fa) && fa > 0) cands.push(fa);
    const den = h2[2] ** 2 - h1[2] ** 2;
    const fb = (h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2) / den;
    if (Number.isFinite(fb) && fb > 0 && Math.abs(den) > 1e-14) cands.push(fb);
    const fs = cands.map(Math.sqrt).filter((f) => f > 0.25 * w && f < 12 * w);
    let f = fs.length ? fs.reduce((a, b) => a + b, 0) / fs.length : null;
    // fast frontale Ansicht -> Brennweite unbestimmbar; dann die typische Handy-Brennweite nehmen
    if (fGuess && (!f || f < 0.4 * fGuess || f > 2.5 * fGuess)) f = fGuess;
    if (!f) return null;
    const kin = (v) => [v[0] / f, v[1] / f, v[2]];
    const n = (v) => Math.hypot(v[0], v[1], v[2]);
    const a1 = kin(h1), a2 = kin(h2), a3 = kin(h3);
    let l = 2 / (n(a1) + n(a2));
    if (a3[2] * l < 0) l = -l; // Scheibe liegt vor der Kamera
    const r1 = a1.map((v) => v * l), r2 = a2.map((v) => v * l), t = a3.map((v) => v * l);
    const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const camZ = -dot(r3, t); // z-Koordinate der Kamera im Scheiben-System
    const front = camZ > 0 ? 1 : -1;
    function project(x, y, z) {
      const P = [0, 1, 2].map((i) => r1[i] * x + r2[i] * y + r3[i] * z + t[i]);
      return [(f * P[0]) / P[2] + cx, (f * P[1]) / P[2] + cy];
    }
    // Bildrichtung, in die ein Pfeil mit Spitze bei (x,y) aus der Scheibe ragt
    function flightDir(x, y, len = 100) {
      const a = project(x, y, 0), b = project(x, y, front * len);
      return [b[0] - a[0], b[1] - a[1]];
    }
    // Kameraposition im Scheiben-System (mm): C = -R^T t
    const center = [r1, r2, r3].map((r) => -(r[0] * t[0] + r[1] * t[1] + r[2] * t[2]));
    return { f, project, flightDir, front, camZ: Math.abs(camZ), center, r1, r2, r3 };
  }

  // ---------- Wo ist die 20? ----------
  // Das Rot/Grün-Muster wiederholt sich alle 36°, die Farben allein verraten die 20 also nicht.
  // Reihenfolge der Hinweise: 1) Schwerkraft (Lagesensor des Handys: die Scheibe hängt mit der 20 nach oben),
  // 2) Richtung der 20 in der bisherigen Kalibrierung (gleiche Kameraposition), 3) „oben im Bild“.
  // pts: 4 Kalibrierpunkte in Pixeln. opts: { up: Oben-Richtung in Kamera-Koordinaten [x rechts, y unten, z nach vorn],
  //   prevDir: Bildrichtung (Grad, 0 = oben, im Uhrzeigersinn) der 20 in der alten Kalibrierung, pp, fGuess }
  const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  function rotate(pts, deg) {
    const Hb2i = solveH(CAL_DST, pts);
    return CAL_DST.map((_, i) => applyH(Hb2i, ...Board.polar(170, i * 90 + deg)));
  }
  function dirOf20(pts) {
    const Hb2i = solveH(CAL_DST, pts);
    const c = applyH(Hb2i, 0, 0), p = applyH(Hb2i, 0, -170);
    return (Math.atan2(p[0] - c[0], -(p[1] - c[1])) * 180) / Math.PI;
  }
  // opts.upAngle: Richtung von „oben“ im Bild laut Lagesensor (Grad, 0 = oben im Bild, im Uhrzeigersinn).
  // Das ist nur die Neigung (Drehung) des Handys – robust, braucht keine Brennweite oder Kameraposition.
  function chooseRotation(pts, w, h, opts = {}) {
    const Hb2i = solveH(CAL_DST, pts);
    if (!Hb2i) return { pts, how: 'none' };
    const c = applyH(Hb2i, 0, 0);
    const cands = [];
    for (let k = 0; k < 10; k++) {
      const p = applyH(Hb2i, ...Board.polar(170, k * 36));
      cands.push({ deg: k * 36, dir: (Math.atan2(p[0] - c[0], -(p[1] - c[1])) * 180) / Math.PI });
    }
    const nearestDir = (dir) => cands.reduce((a, b) => (angDiff(b.dir, dir) < angDiff(a.dir, dir) ? b : a));
    let pick = nearestDir(0), how = 'bild';
    if (opts.upAngle != null && Number.isFinite(opts.upAngle)) {
      let a = opts.upAngle;
      if (angDiff(a, 0) > 100) a += 180; // Vorzeichen je nach Gerät verschieden (iPhone): Handy steht nie kopfüber
      pick = nearestDir(a); how = 'sensor';
    } else if (opts.prevDir != null && angDiff(opts.prevDir, 0) < 65) { pick = nearestDir(opts.prevDir); how = 'vorher'; }
    return { pts: pick.deg ? rotate(pts, pick.deg) : pts, how, deg: pick.deg };
  }

  return { CAL_DST, findBoard, findBoardOld, structScore, luma, downscale, cameraFromH, chooseRotation, dirOf20, rotate, solveH, applyH, invertH, colorMaps, blurMaps, scoreH, scorePts, refine, edgeRefine, autoFind, orientUp, reorient, warpGray, nelderMead };
});
