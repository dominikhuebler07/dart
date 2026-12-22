// Pfeilerkennung per Bildvergleich + automatische Scheibenerkennung/Nachführung.
//
// Ablauf pro Wurf:
//  1. Referenzbild der Scheibe merken. Nach einem Wurf (Bild wieder ruhig) mit der Referenz vergleichen:
//     Helligkeit UND Farbe, ausgeglichen um Belichtungs-/Farbschwankungen (blockweise) und um minimale
//     Erschütterungen (1-Pixel-Toleranz).
//  2. Veränderte Stellen zu Pfeilen zusammenfassen (auch wenn Spitze, Barrel und Flight getrennt erscheinen),
//     unplausible Flecken verwerfen (Befestigungen, Kanten, Schatten außerhalb, zu lang/zu breit).
//  3. Pfeilachse robust bestimmen, Richtung aus der Kameraposition ableiten (der Pfeil ragt zur Kamera hin),
//     dann entlang der Achse bis zur echten Spitze weitersuchen (die dünne Spitze ist oft kaum sichtbar).
//  4. Spitze per Homographie in mm auf der Scheibe umrechnen -> Punkte.
// Verrutscht die Kamera, findet BoardFinder die Scheibe über die Farbringe wieder und alles wird nachgezogen.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root.Board || require('./board.js'), root.BoardFinder || require('./boardfinder.js'));
  else root.Detector = factory(root.Board, root.BoardFinder);
})(typeof self !== 'undefined' ? self : this, function (Board, F) {
  const { CAL_DST, solveH, applyH, invertH } = F;
  const MIN_QUALITY = 0.12;   // darunter gilt die Scheibe als "nicht gefunden"
  const SEED_R = 196;         // Pfeile werden nur gesucht, wenn ein Teil innerhalb dieses Radius (mm) liegt
  const GROW_R = 250;         // Flights von Randtreffern dürfen bis hierhin reichen
  const OUTSIDE_R = 180;      // Spitze weiter außen = ignoriert (bzw. Miss mit Auto-Miss); 170–180 = knapp daneben -> Miss

  // ---------- kleine Bildwerkzeuge ----------
  function dilate(bin, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!bin[y * w + x]) continue;
      const y0 = y > 0 ? y - 1 : 0, y1 = y < h - 1 ? y + 1 : y, x0 = x > 0 ? x - 1 : 0, x1 = x < w - 1 ? x + 1 : x;
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) out[yy * w + xx] = 1;
    }
    return out;
  }

  // alle zusammenhängenden Flächen (8er-Nachbarschaft)
  function components(bin, w, h, minSize = 1) {
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const out = [];
    for (let s = 0; s < w * h; s++) {
      if (!bin[s] || seen[s]) continue;
      let sp = 0;
      const pix = [];
      stack[sp++] = s; seen[s] = 1;
      while (sp) {
        const p = stack[--sp];
        pix.push(p);
        const x = p % w, y = (p / w) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (bin[q] && !seen[q]) { seen[q] = 1; stack[sp++] = q; }
          }
        }
      }
      if (pix.length >= minSize) out.push(pix);
    }
    return out.sort((a, b) => b.length - a.length);
  }
  // Kompatibilität (ältere Tests)
  const largestComponent = (bin, w, h) => components(bin, w, h)[0] || [];

  // Hysterese: Fleck in angrenzende Pixel mit schwächerem Unterschied wachsen lassen
  function grow(seed, weak, w, h, limit, allow) {
    const inSet = new Uint8Array(w * h);
    const out = seed.slice();
    for (const p of seed) inSet[p] = 1;
    for (let k = 0; k < out.length; k++) {
      const p = out[k], x = p % w, y = (p / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx;
        if (!inSet[q] && weak[q] && (!allow || allow(xx, yy))) { inSet[q] = 1; out.push(q); }
      }
      if (out.length > limit) break; // Notbremse
    }
    return out;
  }

  // Hauptachse (PCA) einer Pixelmenge
  function pca(pix, w) {
    const n = pix.length;
    let mx = 0, my = 0;
    for (const p of pix) { mx += p % w; my += (p / w) | 0; }
    mx /= n; my /= n;
    let cxx = 0, cyy = 0, cxy = 0;
    for (const p of pix) {
      const dx = (p % w) - mx, dy = ((p / w) | 0) - my;
      cxx += dx * dx; cyy += dy * dy; cxy += dx * dy;
    }
    const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const tr = (cxx + cyy) / n, dt = Math.sqrt(Math.max(0, ((cxx - cyy) / n / 2) ** 2 + (cxy / n) ** 2));
    return { mx, my, dir: [Math.cos(th), Math.sin(th)], l1: tr / 2 + dt, l2: Math.max(0, tr / 2 - dt) };
  }

  // Robuste Pfeilachse: Mittelpunkte quer zur Achse in Scheiben (Bins) bestimmen, Gerade hindurchlegen, Ausreißer weg
  function fitAxis(pix, w) {
    const P0 = pca(pix, w);
    let o = [P0.mx, P0.my], d = P0.dir;
    for (let it = 0; it < 3; it++) {
      const bins = new Map();
      for (const p of pix) {
        const x = p % w, y = (p / w) | 0;
        const t = (x - o[0]) * d[0] + (y - o[1]) * d[1], q = -(x - o[0]) * d[1] + (y - o[1]) * d[0];
        const k = Math.round(t / 1.5);
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(q);
      }
      const pts = [];
      for (const [k, qs] of bins) { qs.sort((a, b) => a - b); pts.push([k * 1.5, qs[qs.length >> 1], qs.length]); }
      if (pts.length < 4) break;
      // gewichtete Gerade q = a + b t (schmale Bereiche zählen mehr: dort sitzt die Achse genau)
      let keep = pts;
      for (let r = 0; r < 2; r++) {
        let sw = 0, st = 0, sq = 0, stt = 0, stq = 0;
        for (const [t, q, c] of keep) { const wt = 1 / (1 + c / 6); sw += wt; st += wt * t; sq += wt * q; stt += wt * t * t; stq += wt * t * q; }
        const den = sw * stt - st * st;
        if (Math.abs(den) < 1e-9) break;
        const b = (sw * stq - st * sq) / den, a = (sq - b * st) / sw;
        const next = keep.filter(([t, q]) => Math.abs(q - (a + b * t)) < 2.5);
        if (r === 1 || next.length < 4) {
          // neue Achse
          const ang = Math.atan(b);
          const nd = [d[0] * Math.cos(ang) - d[1] * Math.sin(ang), d[1] * Math.cos(ang) + d[0] * Math.sin(ang)];
          o = [o[0] - d[1] * a, o[1] + d[0] * a];
          d = nd;
          break;
        }
        keep = next;
      }
    }
    return { o, d };
  }

  // Fehlerfunktion (Abramowitz/Stegun 7.1.26, Fehler < 1,5e-7)
  function erf(x) {
    const sg = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return sg * y;
  }

  // Gewicht je Pixel: dünne Strukturen (Spitze, Barrel, Schaft) zählen viel, flächige (Flight) wenig.
  // Maß = Anzahl gesetzter Nachbarn im 5x5-Fenster.
  function thinWeights(pix, w, h, mem) {
    for (const p of pix) mem[p] = 1;
    const wt = new Float32Array(pix.length);
    for (let k = 0; k < pix.length; k++) {
      const p = pix[k], x = p % w, y = (p / w) | 0;
      let c = 0;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2); yy++) { const o = yy * w; for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx++) c += mem[o + xx]; }
      wt[k] = 1 / Math.max(3, c);
    }
    for (const p of pix) mem[p] = 0;
    return wt;
  }

  // Pfeilachse als Gerade mit der größten Unterstützung durch dünne Strukturen (Hough), nur Geraden durch den
  // Startfleck (die ersten nSeed Pixel). Ein großer Flight-Fleck kann die Richtung so nicht verfälschen.
  // pref (optional): erwartete Richtung (gelernt) – Geraden quer dazu zählen weniger (z. B. ein von der Seite gesehener
  // Flight ist länglich, aber quer zum Pfeil)
  function houghAxis(pix, nSeed, w, h, mem, pref) {
    const n = pix.length;
    if (n < 4) return null;
    const wt = thinWeights(pix, w, h, mem);
    let cx = 0, cy = 0;
    for (const p of pix) { cx += p % w; cy += (p / w) | 0; }
    cx /= n; cy /= n;
    let R = 1;
    for (const p of pix) R = Math.max(R, Math.hypot((p % w) - cx, ((p / w) | 0) - cy));
    const NA = 120, BIN = 1.5, NB = 2 * Math.ceil(R / BIN) + 3, OFF = (NB - 1) / 2;
    const A = new Float32Array(NA * NB), S = new Float32Array(NA * NB);
    const cs = new Float32Array(NA), sn = new Float32Array(NA);
    for (let a = 0; a < NA; a++) { const th = (a * Math.PI) / NA; cs[a] = Math.cos(th); sn[a] = Math.sin(th); }
    for (let k = 0; k < n; k++) {
      const p = pix[k], x = (p % w) - cx, y = ((p / w) | 0) - cy, wk = wt[k], seed = k < nSeed;
      for (let a = 0; a < NA; a++) {
        const b = Math.round((-x * sn[a] + y * cs[a]) / BIN + OFF), j = a * NB + b;
        A[j] += wk;
        if (seed) S[j] += 1;
      }
    }
    let best = -1, ba = 0, bb = 0;
    const minSeed = Math.min(3, nSeed);
    for (let a = 0; a < NA; a++) {
      const c = pref ? cs[a] * pref[0] + sn[a] * pref[1] : 1, pf = pref ? 0.55 + 0.45 * c * c : 1;
      for (let b = 1; b < NB - 1; b++) {
      const j = a * NB + b;
      if (S[j - 1] + S[j] + S[j + 1] < minSeed) continue;
      const sc = (A[j - 1] + A[j] + A[j + 1]) * pf;
      if (sc > best) { best = sc; ba = a; bb = b; }
      }
    }
    if (best < 0) return null;
    const rho = (bb - OFF) * BIN;
    const r = refineAxis(pix, w, [cx - sn[ba] * rho, cy + cs[ba] * rho], [cs[ba], sn[ba]], wt);
    r.score = best;
    return r;
  }

  // Achse verfeinern: gewichtete Gerade durch die dünnen Pixel nahe der gegebenen Geraden
  function refineAxis(pix, w, o, d, wt) {
    const n = pix.length;
    for (let it = 0; it < 3; it++) {
      let sw = 0, st = 0, sq = 0, stt = 0, stq = 0;
      const band = it ? 2.5 : 3.5;
      for (let k = 0; k < n; k++) {
        const p = pix[k], x = (p % w) - o[0], y = ((p / w) | 0) - o[1];
        const t = x * d[0] + y * d[1], q = -x * d[1] + y * d[0];
        if (Math.abs(q) > band) continue;
        const wk = wt[k];
        sw += wk; st += wk * t; sq += wk * q; stt += wk * t * t; stq += wk * t * q;
      }
      const den = sw * stt - st * st;
      if (sw <= 0 || Math.abs(den) < 1e-9) break;
      const b = (sw * stq - st * sq) / den, a0 = (sq - b * st) / sw;
      const ang = Math.atan(b);
      o = [o[0] - d[1] * a0, o[1] + d[0] * a0];
      d = [d[0] * Math.cos(ang) - d[1] * Math.sin(ang), d[1] * Math.cos(ang) + d[0] * Math.sin(ang)];
      if (Math.abs(a0) < 0.05 && Math.abs(ang) < 0.002) break;
    }
    return { o, d };
  }

  // Ältere Schnittstelle: Spitze nur aus der Form (wird für Tests/Fallback behalten)
  function findTip(pix, w, mode, expect) {
    const ax = fitAxis(pix, w);
    let tmin = Infinity, tmax = -Infinity;
    for (const p of pix) { const t = ((p % w) - ax.o[0]) * ax.d[0] + (((p / w) | 0) - ax.o[1]) * ax.d[1]; tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); }
    let lowEnd = true;
    if (expect) lowEnd = ax.d[0] * expect[0] + ax.d[1] * expect[1] > 0;
    const t = lowEnd ? tmin : tmax;
    return { x: ax.o[0] + ax.d[0] * t, y: ax.o[1] + ax.d[1] * t, length: tmax - tmin };
  }

  // Gradienten (zentrale Differenzen) eines Kanals
  function gradients(img, w, h) {
    const gx = new Int16Array(w * h), gy = new Int16Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = img[i + 1] - img[i - 1];
      gy[i] = img[i + w] - img[i - w];
    }
    return [gx, gy];
  }

  // Referenzbild: Helligkeit + Farbanteile (u: rot-grün, v: blau-grün) samt Kantenstärke.
  // Kantenstärke = wie stark sich ein Pixel bei einer winzigen Restverschiebung ändern darf.
  function makeRef(img, w, h, _tolerant, chroma) {
    const R = { img };
    [R.gx, R.gy] = gradients(img, w, h); // doppelte Steigung (zentrale Differenz)
    if (chroma && chroma.u) {
      R.u = chroma.u; R.v = chroma.v;
      const [ux, uy] = gradients(chroma.u, w, h), [vx, vy] = gradients(chroma.v, w, h);
      const gc = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) gc[i] = Math.min(255, (Math.abs(ux[i]) + Math.abs(uy[i]) + Math.abs(vx[i]) + Math.abs(vy[i])) >> 1);
      R.gc = gc;
    }
    return R;
  }

  // 6x6-Gleichungssystem (Gauß mit Pivotsuche)
  function solve6(A, b) {
    const n = 6, M = [];
    for (let r = 0; r < n; r++) { M.push([]); for (let c = 0; c < n; c++) M[r].push(A[r * n + c]); M[r].push(b[r]); }
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-9) return null;
      [M[c], M[piv]] = [M[piv], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }

  function median(arr, n) {
    const a = arr.subarray(0, n);
    a.sort();
    return n ? a[n >> 1] : 0;
  }

  // ---------- Scheibensuche im Hintergrund (Web Worker) ----------
  // Ein Suchlauf kann auf schwachen Handys Sekunden dauern. Im Worker blockiert er die Seite nicht.
  let fw = null, fwFailed = false;
  let fwErrors = 0;
  function finderWorker() {
    if (fwFailed || typeof Worker === 'undefined' || typeof document === 'undefined') return null;
    if (fw) return fw;
    try {
      const meta = document.querySelector('meta[name="ds-build"]');
      const worker = new Worker('finder-worker.js' + (meta ? '?v=' + encodeURIComponent(meta.content) : ''));
      const pending = new Map();
      let seq = 0;
      const failAll = () => { for (const p of pending.values()) p.rej(new Error('Worker')); pending.clear(); };
      worker.onmessage = (e) => {
        const d = e.data || {}, p = pending.get(d.id);
        if (!p) return;
        pending.delete(d.id);
        if (d.err) p.rej(new Error(d.err)); else p.res({ r: d.r, ms: d.ms });
      };
      worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); fwFailed = true; fw = null; failAll(); try { worker.terminate(); } catch (_) {} };
      fw = {
        busy: () => pending.size > 0,
        run(buf, w, h, opts) {
          return new Promise((res, rej) => {
            const id = ++seq;
            pending.set(id, { res, rej });
            try { worker.postMessage({ id, buf, w, h, opts: opts || null }, [buf]); } catch (x) { pending.delete(id); rej(x); }
          });
        },
      };
      return fw;
    } catch (_) { fwFailed = true; return null; }
  }

  // ---------- Detektor (Browser) ----------
  class DartDetector {
    constructor(cb = {}) {
      this.cb = cb;
      this.procW = 1280;       // höchste Auswerte-Breite (wird an Kamera und Handy-Leistung angepasst)
      this.minProcW = 640;  // langsames Handy: nicht gröber als das
      this.threshold = 28;     // Helligkeitsunterschied pro Pixel
      this.tipMode = 'auto';   // auto | lowest | highest
      this.autoMiss = false;   // Pfeile außerhalb der Scheibe automatisch als "Miss" zählen
      this.phase = 'idle';     // idle | throw | pull
      this.autoTrack = true;   // Kamera-Verrutschen automatisch ausgleichen
      this.trackEvery = 25;    // alle ~2,5 s ruhiges Bild prüfen
      this.H = null; this.Hinv = null; this.calib = null;
      this.w = 0; this.h = 0;
      this.running = false;
      this.stable = 0; this.evaluated = true;
      this.quality = null; this.lost = false;
      this.view = { x: 0, y: 0, w: 1, h: 1 }; // Bildausschnitt (digitaler Zoom), normiert aufs Kamerabild
      this.hz = 1;                             // Hardware-Zoom der Kamera
      this.lastDebug = null;
      this.lightGrab = typeof document !== 'undefined'; // kleines Bild für die Bewegungserkennung (nur im Browser)
      if (typeof document !== 'undefined') {
        this.canvas = document.createElement('canvas');
        this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      }
    }

    // keepRefs: Referenzbilder an die neue Lage anpassen statt verwerfen (beim Nachführen)
    setCalibration(pts, keepRefs) {
      const oldHinv = this.Hinv;
      this.calib = pts;
      this.H = pts ? solveH(pts, CAL_DST) : null;
      this.Hinv = this.H ? invertH(this.H) : null;
      this.mask = null;
      if (keepRefs && oldHinv && this.H && this.ref && this.w) {
        const warp = (R) => {
          const wp = (a) => F.warpGray(a, this.w, this.h, this.H, oldHinv);
          const img = wp(R.img);
          const ref = makeRef(img, this.w, this.h, true, R.u ? { u: wp(R.u), v: wp(R.v) } : null);
          ref.invalid = img.invalid; // diese Pixel hat die alte Aufnahme nicht gesehen -> nicht vergleichen
          ref.warped = true;
          return ref;
        };
        const same = this.emptyRef === this.ref;
        this.ref = warp(this.ref);
        this.emptyRef = same ? this.ref : this.emptyRef && warp(this.emptyRef);
        this.buildExclusion(oldHinv);
      } else {
        this.ref = null;
        this.emptyRef = null;
      }
      if (this.w && this.H) this.buildMask();
      if (this.w && this.H && !keepRefs) this.checkFieldRef();
      if (!keepRefs) { this.st0 = null; this.badN = 0; this.lost = false; }
    }

    // ---------- Pfeilrichtung (Spitze -> Flight) aus echten Würfen lernen ----------
    // Aus der Kalibrierung allein lässt sich die Kameraposition oft nicht sicher bestimmen (Handy weit weg, nur
    // leicht schräg): Dann sagt das Kameramodell die Richtung, in die ein Pfeil im Bild aus der Scheibe ragt, falsch
    // voraus – im schlimmsten Fall genau verkehrt herum, und der Flight wird für die Spitze gehalten.
    // Deshalb merkt sich die App bei jedem eindeutigen Pfeil (breiter Flight an einem Ende, dünne Spitze am anderen)
    // die echte Richtung. Ab 3 Pfeilen gilt das Gelernte. Gespeichert in „Sensor-Koordinaten“ (ganzes Kamerabild,
    // unabhängig vom Zoom), damit es Zoom-Änderungen übersteht.
    toSensor(x, y) {
      const v = this.view, hz = this.hz || 1, A = (this.w * v.h) / (this.h * v.w);
      return [(0.5 + (v.x + ((x + 0.5) / this.w) * v.w - 0.5) / hz) * A, 0.5 + (v.y + ((y + 0.5) / this.h) * v.h - 0.5) / hz];
    }
    sensorPerPx() { return this.view.h / ((this.hz || 1) * this.h); }
    boardRefSensor() {
      const c = applyH(this.Hinv, 0, 0), e = applyH(this.Hinv, 170, 0), f = applyH(this.Hinv, 0, 170);
      const C = this.toSensor(c[0] * this.w - 0.5, c[1] * this.h - 0.5);
      const E = this.toSensor(e[0] * this.w - 0.5, e[1] * this.h - 0.5), G = this.toSensor(f[0] * this.w - 0.5, f[1] * this.h - 0.5);
      return { cx: C[0], cy: C[1], r: (Math.hypot(E[0] - C[0], E[1] - C[1]) + Math.hypot(G[0] - C[0], G[1] - C[1])) / 2 };
    }
    // neue Kalibrierung: steht die Kamera woanders, gilt das Gelernte nicht mehr
    checkFieldRef() {
      const R = this.boardRefSensor();
      const F0 = this.field;
      if (F0 && F0.ref && Math.hypot(R.cx - F0.ref.cx, R.cy - F0.ref.cy) < 0.04 && Math.abs(R.r / F0.ref.r - 1) < 0.08) return;
      // Kamera steht woanders: gelernte Pfeilrichtung UND gelernte Spitzen-Korrektur gelten nicht mehr
      if (F0 && ((this.tipBias || 0) !== 0 || (this.rotFix || 0) !== 0)) { this.tipBias = 0; this.biasSamples = []; this.rotFix = 0; this.rotSamples = []; this.cb.onBias && this.cb.onBias(0, true); }
      this.field = { obs: [], fit: null, conflicts: 0, ref: R };
    }
    exportField() { return this.field ? { obs: this.field.obs, ref: this.field.ref } : null; }
    importField(f) {
      if (!f || !Array.isArray(f.obs) || !f.ref) return;
      this.field = { obs: f.obs.slice(-16), fit: null, conflicts: 0, ref: f.ref };
      if (this.H && this.w) this.checkFieldRef();
      this.fitField();
    }
    learnFlight(tip, fdir, Lpx) {
      if (!this.H || !this.w) return;
      if (!this.field) this.checkFieldRef();
      const F0 = this.field;
      const pred = this.fieldDirAt(tip[0], tip[1]);
      if (pred && pred[0] * fdir[0] + pred[1] * fdir[1] < 0.5) {
        // Gelerntes passt nicht mehr (Kamera bewegt?) -> nach mehreren Widersprüchen neu lernen
        if (++F0.conflicts >= 3) { F0.obs = []; F0.conflicts = 0; }
      } else F0.conflicts = Math.max(0, F0.conflicts - 1);
      const [X, Y] = this.toSensor(tip[0], tip[1]);
      F0.obs.push({ X: +X.toFixed(4), Y: +Y.toFixed(4), dx: +fdir[0].toFixed(3), dy: +fdir[1].toFixed(3), L: +(Lpx * this.sensorPerPx()).toFixed(4) });
      if (F0.obs.length > 16) F0.obs.shift();
      this.fitField();
      this.cb.onField && this.cb.onField(this.exportField());
    }
    fitField() {
      const F0 = this.field;
      if (!F0) return;
      let use = F0.obs.filter((o) => Number.isFinite(o.dx));
      F0.fit = null;
      if (use.length < 3) return;
      let fit = null;
      for (let iter = 0; iter < 3; iter++) {
        let sx = 0, sy = 0, a = 0, b = 0, c = 0, u = 0, v = 0, mx = 0, my = 0;
        for (const o of use) {
          sx += o.dx; sy += o.dy; mx += o.X; my += o.Y;
          const n0 = -o.dy, n1 = o.dx, k = n0 * o.X + n1 * o.Y;
          a += n0 * n0; b += n0 * n1; c += n1 * n1; u += n0 * k; v += n1 * k;
        }
        const ml = Math.hypot(sx, sy) || 1, md = [sx / ml, sy / ml];
        mx /= use.length; my /= use.length;
        let spread = 0;
        for (const o of use) spread += (o.X - mx) ** 2 + (o.Y - my) ** 2;
        spread = Math.sqrt(spread / use.length);
        // Fluchtpunkt der Pfeile nur, wenn die Würfe über die Scheibe verteilt sind und die Richtungen sich klar ändern;
        // sonst (Kamera weit weg, Würfe nah beisammen) ist eine gemeinsame Richtung genauer
        const det = a * c - b * b, minEig = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
        let V = null, sgn = 1;
        if (use.length >= 5 && spread > 0.06 && minEig > 0.06 * use.length && Math.abs(det) > 1e-9) {
          V = [(c * u - b * v) / det, (a * v - b * u) / det];
          if (Math.hypot(V[0] - mx, V[1] - my) > 6) V = null;
          else { let s1 = 0; for (const o of use) s1 += Math.sign(o.dx * (V[0] - o.X) + o.dy * (V[1] - o.Y)); sgn = s1 >= 0 ? 1 : -1; }
        }
        const Ls = use.map((o) => o.L).filter((x) => x > 0).sort((p, q) => p - q);
        // wie weit streuen die beobachteten Richtungen um die mittlere? (für Vorhersagen weit außerhalb davon)
        let minCos = 1;
        for (const o of use) minCos = Math.min(minCos, o.dx * md[0] + o.dy * md[1]);
        fit = { V, sgn, md, minCos, L: Ls.length ? Ls[Ls.length >> 1] : null, n: use.length };
        const predict = (o) => { if (!V) return md; const dx = V[0] - o.X, dy = V[1] - o.Y, l = Math.hypot(dx, dy) || 1; return [(sgn * dx) / l, (sgn * dy) / l]; };
        const keep = use.filter((o) => { const p = predict(o); return p[0] * o.dx + p[1] * o.dy > 0.82; }); // < ~35° Abweichung
        if (keep.length === use.length || keep.length < 3) break;
        use = keep;
      }
      F0.fit = fit;
    }
    // gelernte Richtung (Einheitsvektor im Bild, Spitze -> Flight) an einer Bildstelle, oder null
    fieldDirAt(x, y) {
      const fit = this.field && this.field.fit;
      if (!fit) return null;
      if (!fit.V) return fit.md;
      const [X, Y] = this.toSensor(x, y), dx = fit.V[0] - X, dy = fit.V[1] - Y, l = Math.hypot(dx, dy);
      if (l < 0.05) return fit.md;
      const d = [(fit.sgn * dx) / l, (fit.sgn * dy) / l];
      // Vorhersage weit außerhalb aller beobachteten Richtungen (z. B. auf der anderen Seite des Fluchtpunkts,
      // wenn erst wenige Würfe gelernt sind) -> lieber nichts behaupten
      if (fit.minCos != null && fit.n < 10 && d[0] * fit.md[0] + d[1] * fit.md[1] < fit.minCos - 0.6) return null;
      return d;
    }
    // Pfeil-Vektor (Pixel) an einer Bildstelle: Richtung gelernt (sonst Kameramodell), Länge vom Modell bzw. gelernt
    flightAt(x, y, len = 110) {
      let m = null;
      if (this.cam) { const [bx, by] = applyH(this.H, (x + 0.5) / this.w, (y + 0.5) / this.h); m = this.cam.flightDir(bx, by, len); }
      const f = this.fieldDirAt(x, y);
      if (!f) return m;
      let L = m ? Math.hypot(m[0], m[1]) : len * this.scaleAt(x, y);
      const fit = this.field.fit;
      if (fit.L && len >= 100) L = Math.max(L, (fit.L / this.sensorPerPx()) * 1.1); // nie kürzer als echte Pfeile
      return [f[0] * L, f[1] * L];
    }

    // Kalibrierung um (dx, dy) Pixel verschieben (gemessene Erschütterung). Referenzbilder bleiben, wie sie sind:
    // der Bildvergleich misst die Verschiebung jedes Mal selbst und rechnet sie heraus.
    shiftCalibration(P) {
      if (!this.calib) return;
      // ein Scheibenpunkt, der in der Referenz bei q lag, liegt jetzt bei q - Bewegung(q)
      this.calib = this.calib.map(([u, v]) => {
        const [mx, my] = this.motionAt(P, u * this.w, v * this.h);
        return [u - mx / this.w, v - my / this.h];
      });
      this.H = solveH(this.calib, CAL_DST);
      this.Hinv = invertH(this.H);
      this.buildMask();
      this.cb.onShift && this.cb.onShift({ calib: this.calib });
    }

    // Bereiche der schon gezählten Pfeile in die neue Kameralage übertragen. Sie werden nach einem
    // Verrutschen ignoriert, weil die aus der Scheibe ragenden Pfeile nicht exakt umzurechnen sind.
    buildExclusion(oldHinv) {
      const { w, h } = this;
      if (!this.turnBlobs || !this.turnBlobs.length) { this.exclude = null; return; }
      const oldH = invertH(oldHinv);
      let ex = new Uint8Array(w * h);
      for (const blob of this.turnBlobs) for (const p of blob) {
        const [bx, by] = applyH(oldH, ((p % w) + 0.5) / w, (((p / w) | 0) + 0.5) / h);
        const [u, v] = applyH(this.Hinv, bx, by);
        const x = Math.round(u * w - 0.5), y = Math.round(v * h - 0.5);
        if (x >= 0 && y >= 0 && x < w && y < h) ex[y * w + x] = 1;
      }
      for (let k = 0; k < 4; k++) ex = dilate(ex, w, h);
      this.exclude = ex;
      this.turnBlobs = this.turnBlobs.map(() => []); // alte Positionen verfallen, Bereiche stehen in exclude
    }

    // Zoom/Ausschnitt ändern. Die Kalibrierung wird mit umgerechnet (Hardware-Zoom = Skalierung um die Bildmitte).
    setView(view, hz = this.hz) {
      const ov = this.view, oh = this.hz;
      this.skipRealignOnce = false; // neuer Ausschnitt: immer nachmessen
      this.view = view;
      this.hz = hz;
      if (!this.calib) return;
      const conv = ([u, v]) => {
        const fx = ov.x + u * ov.w, fy = ov.y + v * ov.h;          // im alten Kamerabild
        const gx = 0.5 + (fx - 0.5) / oh, gy = 0.5 + (fy - 0.5) / oh; // ohne Hardware-Zoom
        const hx = 0.5 + (gx - 0.5) * hz, hy = 0.5 + (gy - 0.5) * hz; // im neuen Kamerabild
        return [(hx - view.x) / view.w, (hy - view.y) / view.h];
      };
      this.setCalibration(this.calib.map(conv), true);
      this.prev = null; this.prevSm = null; // nächstes Bild: Lage über die Farbringe prüfen
      this.freshAfterView = true; // und Referenz in der neuen Schärfe aufnehmen
    }

    toBoard(u, v) { return this.H ? applyH(this.H, u, v) : null; }
    toImage(x, y) { return this.Hinv ? applyH(this.Hinv, x, y) : null; }

    start(video) {
      this.video = video;
      if (this.running) return;
      this.running = true;
      const loop = () => {
        if (!this.running) return;
        try { this.tick(); } catch (e) { console.error(e); }
        // Pause (Gegner dran, kein Spiel): seltener schauen spart Akku; beim Werfen/Ziehen volles Tempo
        this.timer = setTimeout(loop, this.phase === 'idle' && this.H && !this.lost ? 220 : 90);
      };
      loop();
    }

    stop() { this.running = false; clearTimeout(this.timer); this.ref = null; this.emptyRef = null; this.prev = null; this.prevSm = null; }

    ensureSize() {
      const v = this.video;
      if (!v || !v.videoWidth) return false;
      // nicht feiner als das Kamerabild selbst (Hochskalieren bringt nichts), nicht gröber als minProcW
      const native = Math.round(v.videoWidth * this.view.w);
      const w = Math.max(Math.min(this.minProcW, native), Math.min(this.procW, native) & ~7);
      const h = Math.round((w * v.videoHeight * this.view.h) / (v.videoWidth * this.view.w));
      if (w !== this.w || h !== this.h) {
        this.w = w; this.h = h;
        this.canvas.width = w; this.canvas.height = h;
        this.cur = new Uint8Array(w * h);
        this.tmp = new Uint8Array(w * h);
        this.cu = new Uint8Array(w * h); this.cv = new Uint8Array(w * h);
        this.prev = null; this.prevSm = null; this.ref = null; this.emptyRef = null; this.mask = null; this.avgY = null;
      }
      return true;
    }

    buildMask() {
      const { w, h } = this;
      this.mask = new Uint8Array(w * h);  // 1 = Pfeil darf hier beginnen, 2 = nur Wachsen erlaubt
      this.radius = new Uint8Array(w * h); // Abstand zum Bull in 2-mm-Schritten (für schnelle Abfragen)
      let n = 0, inner = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const [bx, by] = applyH(this.H, (x + 0.5) / w, (y + 0.5) / h);
        const r = Math.hypot(bx, by), i = y * w + x;
        this.radius[i] = Math.min(255, r / 2);
        if (r < SEED_R) { this.mask[i] = 1; n++; }
        else if (r < GROW_R) this.mask[i] = 2;
        if (r < 182) inner++;
      }
      this.boardPx = Math.max(inner, 1);
      this.maskPx = Math.max(n, 1);
      // Kamera-Modell (Scheibe mm -> Bild Pixel), um die Pfeilrichtung vorherzusagen.
      // Optische Achse = Mitte des vollen Kamerabildes (bei Zoom-Ausschnitt nicht die Mitte des Ausschnitts).
      const S = [w, 0, 0, 0, h, 0, 0, 0, 1], Hn = this.Hinv, Hpx = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { let v = 0; for (let k = 0; k < 3; k++) v += S[r * 3 + k] * Hn[k * 3 + c]; Hpx.push(v); }
      const vw = this.view;
      const pp = [((0.5 - vw.x) / vw.w) * w, ((0.5 - vw.y) / vw.h) * h];
      const fGuess = this.fGuess(); // typische Handy-Hauptkamera (~70° Bildwinkel über die lange Seite)
      this.cam = F.cameraFromH(Hpx, w, h, pp, fGuess);
    }

    // Erwartete Brennweite (Pixel des Auswertebildes): ~70° Bildwinkel über die LANGE Seite des vollen Kamerabildes.
    // Hochformat (Handy hochkant): lange Seite = Höhe. Früher über die Breite gerechnet -> im Hochformat ~1,8x zu klein,
    // dann stimmten erwartete Pfeil-Richtung/-Länge oft nicht (erste Würfe evtl. als "zu lang" verworfen).
    fGuess() {
      const vw = this.view, fullW = this.w / vw.w, fullH = this.h / vw.h;
      return 0.72 * (this.hz || 1) * Math.max(fullW, fullH);
    }

    // Wie gut kann diese Kameraposition messen? Pixel pro mm an der ungünstigsten Stelle der Scheibe
    // (in der am stärksten gestauchten Richtung) und Blickwinkel zur Scheibe.
    qualityInfo() {
      if (!this.Hinv || !this.w) return null;
      const { w, h } = this;
      let worst = Infinity;
      for (let r = 0; r <= 170; r += 34) for (let a = 0; a < 360; a += r ? 30 : 360) {
        const [bx, by] = Board.polar(r, a);
        const p = applyH(this.Hinv, bx, by), px = applyH(this.Hinv, bx + 1, by), py = applyH(this.Hinv, bx, by + 1);
        const J = [(px[0] - p[0]) * w, (py[0] - p[0]) * w, (px[1] - p[1]) * h, (py[1] - p[1]) * h];
        // kleinster Singulärwert der 2x2-Jacobi-Matrix = Pixel pro mm in der schlechtesten Richtung
        const a2 = J[0] * J[0] + J[2] * J[2], b2 = J[0] * J[1] + J[2] * J[3], c2 = J[1] * J[1] + J[3] * J[3];
        const sMin = Math.sqrt(Math.max(0, (a2 + c2) / 2 - Math.sqrt(((a2 - c2) / 2) ** 2 + b2 * b2)));
        worst = Math.min(worst, sMin);
      }
      let angle = null, dist = null;
      if (this.cam && this.cam.center) {
        const [cx, cy, cz] = this.cam.center;
        dist = Math.hypot(cx, cy, cz);
        angle = Math.round((Math.acos(Math.min(1, Math.abs(cz) / dist)) * 180) / Math.PI); // 0° = frontal
      }
      const level = worst >= 0.9 ? 3 : worst >= 0.6 ? 2 : worst >= 0.4 ? 1 : 0;
      return { pxPerMm: worst, mmPerPx: 1 / worst, angle, dist, level };
    }

    // Pixel pro mm an einer Bildstelle (Pixel-Koordinaten)
    scaleAt(x, y) {
      const { w, h } = this;
      const [bx, by] = applyH(this.H, (x + 0.5) / w, (y + 0.5) / h);
      const a = applyH(this.Hinv, bx + 1, by), b = applyH(this.Hinv, bx, by + 1);
      return (Math.hypot(a[0] * w - x - 0.5, a[1] * h - y - 0.5) + Math.hypot(b[0] * w - x - 0.5, b[1] * h - y - 0.5)) / 2;
    }

    grab() {
      const { w, h, ctx } = this, v = this.video, c = this.view;
      const vw = v.videoWidth, vh = v.videoHeight;
      ctx.drawImage(v, c.x * vw, c.y * vh, c.w * vw, c.h * vh, 0, 0, w, h);
      this.rgba = ctx.getImageData(0, 0, w, h).data;
      this.grayStale = true; // Graubild wird nur bei Bedarf (ruhiges Bild) berechnet
      this.smFresh = false;
    }

    // Nur ein kleines Helligkeitsbild (halbe Breite/Höhe) für die Bewegungserkennung: das Verkleinern macht die
    // Grafikkarte, ausgelesen wird nur ein Viertel der Pixel. Das große Bild holen wir erst, wenn es ruhig ist.
    grabSmall() {
      const w2 = this.w >> 1, h2 = this.h >> 1, v = this.video, c = this.view;
      if (!this.smCanvas) {
        this.smCanvas = document.createElement('canvas');
        this.smCtx = this.smCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (this.smCanvas.width !== w2 || this.smCanvas.height !== h2) { this.smCanvas.width = w2; this.smCanvas.height = h2; }
      const vw = v.videoWidth, vh = v.videoHeight;
      this.smCtx.drawImage(v, c.x * vw, c.y * vh, c.w * vw, c.h * vh, 0, 0, w2, h2);
      const d = this.smCtx.getImageData(0, 0, w2, h2).data;
      if (!this.sm || this.sm.length !== w2 * h2) { this.sm = new Uint8Array(w2 * h2); this.prevSm = null; }
      const sm = this.sm;
      for (let i = 0, j = 0; i < sm.length; i++, j += 4) sm[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
      this.smFresh = true;
    }

    ensureGray() { if (this.grayStale && this.rgba) this.toGray(this.rgba); }

    // halbe Auflösung, nur Helligkeit: für die schnelle Bewegungserkennung bei jedem Bild
    makeSmall() {
      const { w, h, rgba: d } = this;
      const w2 = w >> 1, h2 = h >> 1;
      if (!this.sm || this.sm.length !== w2 * h2) { this.sm = new Uint8Array(w2 * h2); this.prevSm = null; }
      const sm = this.sm;
      for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        const j = ((2 * y) * w + 2 * x) * 4, k = j + 4 * w + 4;
        sm[y * w2 + x] = ((d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) + (d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29)) >> 9;
      }
    }

    motionSmall() {
      const { w, h, mask, sm, prevSm } = this, T = this.threshold;
      const w2 = w >> 1, h2 = h >> 1;
      // Verteilung der Änderungen auf ein 5×5-Raster: Wackelt die Kamera, ändert sich das Bild überall
      // (an allen Kanten der Scheibe) – ein Arm oder Pfeil ändert nur einen Teil.
      // Helligkeit, die sich in einem ganzen Feld gleichmäßig ändert (Belichtungsautomatik, flackerndes Licht,
      // Wolke vor dem Fenster), ist KEINE Bewegung: Pro Feld wird die Helligkeitsänderung (Faktor) herausgerechnet.
      const G = 5, tot = new Int32Array(G * G), chg = new Int32Array(G * G);
      const sA = new Float64Array(G * G), sB = new Float64Array(G * G);
      const cellOf = (x, y) => Math.min(G - 1, ((y * G) / h2) | 0) * G + Math.min(G - 1, ((x * G) / w2) | 0);
      for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        if (mask[(2 * y) * w + 2 * x] !== 1) continue;
        const i = y * w2 + x, g = cellOf(x, y);
        tot[g]++; sA[g] += sm[i]; sB[g] += prevSm[i];
      }
      const gain = new Float32Array(G * G);
      for (let g = 0; g < G * G; g++) gain[g] = tot[g] ? Math.max(0.5, Math.min(2, (sA[g] + 20 * tot[g]) / (sB[g] + 20 * tot[g]))) : 1;
      let c = 0;
      for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        if (mask[(2 * y) * w + 2 * x] !== 1) continue;
        const i = y * w2 + x, g = cellOf(x, y);
        const dd = sm[i] + 20 - (prevSm[i] + 20) * gain[g];
        if (dd > T || dd < -T) { c++; chg[g]++; }
      }
      let cells = 0, moved = 0;
      for (let g = 0; g < G * G; g++) if (tot[g] >= 30) { cells++; if (chg[g] >= Math.max(3, tot[g] * 0.02)) moved++; }
      const spread = cells >= 6 ? moved / cells : 0;
      this.shakeRun = spread >= 0.8 ? (this.shakeRun || 0) + 1 : 0;
      if (this.shakeRun >= 2) this.camMovedAt = Date.now();
      return c * 4; // auf volle Auflösung hochgerechnet
    }

    toGray(d) {
      const { w, h } = this;
      const n = w * h;
      if (!this.cu || this.cu.length !== n) { this.cu = new Uint8Array(n); this.cv = new Uint8Array(n); }
      if (!this.tmp || this.tmp.length !== n) this.tmp = new Uint8Array(n);
      if (!this.cur || this.cur.length !== n) this.cur = new Uint8Array(n);
      const g = this.tmp;
      const u0 = this.u0 && this.u0.length === n ? this.u0 : (this.u0 = new Uint8Array(n));
      const v0 = this.v0 && this.v0.length === n ? this.v0 : (this.v0 = new Uint8Array(n));
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
        u0[i] = ((d[j] - d[j + 1]) >> 1) + 128;     // rot-grün
        v0[i] = ((d[j + 2] - d[j + 1]) >> 1) + 128; // blau-grün
      }
      // leichter 1-2-1-Weichzeichner gegen Rauschen (dünne Spitzen bleiben erhalten)
      this.blur121(g, this.cur);
      this.blur121(u0, this.cu);
      this.blur121(v0, this.cv);
      this.grayStale = false;
    }

    blur121(src, out) {
      const { w, h } = this;
      const t = this.blurTmp && this.blurTmp.length === w * h ? this.blurTmp : (this.blurTmp = new Uint16Array(w * h));
      for (let y = 0; y < h; y++) {
        const o = y * w;
        for (let x = 0; x < w; x++) t[o + x] = src[o + (x > 0 ? x - 1 : x)] + 2 * src[o + x] + src[o + (x < w - 1 ? x + 1 : x)];
      }
      for (let y = 0; y < h; y++) {
        const ou = (y > 0 ? y - 1 : y) * w, o = y * w, od = (y < h - 1 ? y + 1 : y) * w;
        for (let x = 0; x < w; x++) out[o + x] = (t[ou + x] + 2 * t[o + x] + t[od + x] + 8) >> 4;
      }
    }

    // Belichtung/Farbe blockweise ausgleichen: pro Block Median von Helligkeits-Verhältnis und Farbverschiebung
    normalizer(a, R) {
      const { w, h, mask } = this;
      const BX = 8, BY = Math.max(3, Math.round((8 * h) / w));
      const bw = w / BX, bh = h / BY;
      const useC = !!(R.u && this.cu && a === this.cur);
      const gain = new Float32Array(BX * BY), uo = new Float32Array(BX * BY), vo = new Float32Array(BX * BY);
      const bufG = new Float32Array(Math.ceil(bw / 2 + 1) * Math.ceil(bh / 2 + 1) + 8);
      const bufU = new Float32Array(bufG.length), bufV = new Float32Array(bufG.length);
      const allG = [], allU = [], allV = [];
      const ok = new Uint8Array(BX * BY);
      for (let by = 0; by < BY; by++) for (let bx = 0; bx < BX; bx++) {
        let k = 0;
        const x0 = Math.floor(bx * bw), x1 = Math.floor((bx + 1) * bw), y0 = Math.floor(by * bh), y1 = Math.floor((by + 1) * bh);
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
          const i = y * w + x;
          if (!mask[i]) continue;
          const gr = (a[i] + 8) / (R.img[i] + 8);
          // nur kleine Änderungen zählen (Belichtung/Farbstich); Pfeile/Flights würden die Korrektur verfälschen
          if (gr < 0.8 || gr > 1.25) continue;
          if (useC) {
            const du = this.cu[i] - R.u[i], dv = this.cv[i] - R.v[i];
            if (du > 14 || du < -14 || dv > 14 || dv < -14) continue;
            bufU[k] = du; bufV[k] = dv;
          }
          bufG[k] = gr;
          k++;
        }
        const bi = by * BX + bx;
        if (k >= 40) {
          ok[bi] = 1;
          gain[bi] = median(bufG, k); allG.push(gain[bi]);
          if (useC) { uo[bi] = median(bufU, k); vo[bi] = median(bufV, k); allU.push(uo[bi]); allV.push(vo[bi]); }
        }
      }
      const med = (arr, d) => { if (!arr.length) return d; arr.sort((x, y) => x - y); return arr[arr.length >> 1]; };
      const gG = med(allG, 1), gU = med(allU, 0), gV = med(allV, 0);
      for (let i = 0; i < BX * BY; i++) if (!ok[i]) { gain[i] = gG; uo[i] = gU; vo[i] = gV; }
      // bilinear interpoliert abfragen
      return {
        useC,
        at(x, y) {
          let fx = x / bw - 0.5, fy = y / bh - 0.5;
          fx = Math.max(0, Math.min(BX - 1.001, fx)); fy = Math.max(0, Math.min(BY - 1.001, fy));
          const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy;
          const i00 = iy * BX + ix, i10 = i00 + 1, i01 = i00 + BX, i11 = i01 + 1;
          const L = (arr) => (arr[i00] * (1 - ax) + arr[i10] * ax) * (1 - ay) + (arr[i01] * (1 - ax) + arr[i11] * ax) * ay;
          return [L(gain), L(uo), L(vo)];
        },
      };
    }

    // Misst die (Sub-Pixel-)Bewegung zwischen Referenz und aktuellem Bild (Erschütterung beim Einschlag):
    // affin (Verschiebung + leichte Drehung/Skalierung), Lucas-Kanade über die ganze Scheibe.
    // Ergebnis p: Verschiebung an (x,y) = [p0 + p1*X + p2*Y, p3 + p4*X + p5*Y] mit X=(x-w/2)/w, Y=(y-h/2)/w.
    // Pixel mit großem Unterschied (Pfeile) zählen nicht mit.
    estimateMotion(a, R, N) {
      const { w, h, mask } = this, img = R.img, gx = R.gx, gy = R.gy;
      const p = [0, 0, 0, 0, 0, 0];
      const J = new Float64Array(6);
      for (let it = 0; it < 6; it++) {
        const A = new Float64Array(36), b = new Float64Array(6);
        for (let y0 = 8; y0 < h - 8; y0 += 8) for (let x0 = 8; x0 < w - 8; x0 += 8) {
          const X = (x0 + 4 - w / 2) / w, Y = (y0 + 4 - h / 2) / w;
          const dx = p[0] + p[1] * X + p[2] * Y, dy = p[3] + p[4] * X + p[5] * Y;
          const ix = Math.floor(dx), iy = Math.floor(dy), fx = dx - ix, fy = dy - iy, off = iy * w + ix;
          const [g] = N.at(x0 + 4, y0 + 4);
          for (let y = y0; y < y0 + 8; y += 2) for (let x = x0; x < x0 + 8; x += 2) {
            const i = y * w + x;
            if (!mask[i] || (R.invalid && R.invalid[i])) continue;
            const ex = gx[i], ey = gy[i];
            if (ex === 0 && ey === 0) continue;
            const j = i + off;
            if (j < w || j >= w * h - w - 1) continue;
            const rv = (img[j] * (1 - fx) + img[j + 1] * fx) * (1 - fy) + (img[j + w] * (1 - fx) + img[j + w + 1] * fx) * fy;
            const e = a[i] - ((rv + 8) * g - 8);
            if (e > 30 || e < -30) continue; // Pfeil o. ä.
            const Ix = 0.5 * ex * g, Iy = 0.5 * ey * g;
            const Xp = (x - w / 2) / w, Yp = (y - h / 2) / w;
            J[0] = Ix; J[1] = Ix * Xp; J[2] = Ix * Yp; J[3] = Iy; J[4] = Iy * Xp; J[5] = Iy * Yp;
            for (let r = 0; r < 6; r++) { b[r] += J[r] * e; for (let c = r; c < 6; c++) A[r * 6 + c] += J[r] * J[c]; }
          }
        }
        for (let r = 0; r < 6; r++) for (let c = 0; c < r; c++) A[r * 6 + c] = A[c * 6 + r];
        for (let r = 0; r < 6; r++) A[r * 6 + r] *= 1.0001; // leichte Dämpfung
        const d = solve6(A, b);
        if (!d) break;
        for (let k = 0; k < 6; k++) p[k] += d[k];
        if (Math.abs(p[0]) > 4 || Math.abs(p[3]) > 4) break;
        if (Math.abs(d[0]) + Math.abs(d[3]) + 0.5 * (Math.abs(d[1]) + Math.abs(d[2]) + Math.abs(d[4]) + Math.abs(d[5])) < 0.02) break;
      }
      return p;
    }

    // Bewegung an einer Bildstelle
    motionAt(p, x, y) {
      const X = (x - this.w / 2) / this.w, Y = (y - this.h / 2) / this.w;
      return [p[0] + p[1] * X + p[2] * Y, p[3] + p[4] * X + p[5] * Y];
    }

    // Vergleicher für ein Bild gegen eine Referenz: Belichtung/Farbe ausgeglichen, Erschütterung herausgerechnet.
    // Vor der Abfrage eines Pixels: at(x, y) für dessen Block; pixel(i, x, y) -> [Helligkeits-, Farbabweichung]
    comparator(a, R) {
      const { w, h } = this;
      const N = this.normalizer(a, R);
      const P = this.estimateMotion(a, R, N);
      const self = this, mask = this.mask;
      const img = R.img, gx = R.gx, gy = R.gy, ru = R.u, rv = R.v, gc = R.gc, inv = R.invalid;
      const useC = N.useC, cu = this.cu, cv = this.cv;
      const shadowAware = this.shadowAware !== false;
      const SH_KMIN = this.shKMin ?? 0.4, SH_KMAX = 0.96, SH_RES = this.shRes ?? 4, SH_KEEP = this.shKeep ?? 0.15;
      const SH_YP = this.shYp ?? 60, SH_CMIN2 = (this.shCmin ?? 5) ** 2, SH_DARK = this.shDark ?? 75;
      // Rest-Unschärfe (Pixel): frische Referenz sehr genau; auf neue Kameralage umgerechnete Referenz ungenauer
      const BAND = R.warped ? 1.0 : 0.3;
      let off = 0, k00 = 1, k10 = 0, k01 = 0, k11 = 0, g = 1, uo = 0, vo = 0, bx = -1, by = -1;
      const [cdx, cdy] = this.motionAt(P, w / 2, h / 2);
      return {
        N, P, dx: cdx, dy: cdy,
        // rohe Abweichung (ohne Toleranz/Schatten): [|Helligkeit|, |Farbe U|+|Farbe V|] – für die Rausch-Schätzung
        raw(i) {
          if (inv && inv[i]) return null;
          const j = i + off;
          if (j < 0 || j >= w * h - w - 1) return null;
          const r = img[j] * k00 + img[j + 1] * k10 + img[j + w] * k01 + img[j + w + 1] * k11;
          const dY = Math.abs(a[i] - ((r + 8) * g - 8));
          if (!useC) return [dY, 0];
          const ur = ru[j] * k00 + ru[j + 1] * k10 + ru[j + w] * k01 + ru[j + w + 1] * k11;
          const vr = rv[j] * k00 + rv[j + 1] * k10 + rv[j + w] * k01 + rv[j + w + 1] * k11;
          return [dY, Math.abs(cu[i] - uo - ur) + Math.abs(cv[i] - vo - vr)];
        },
        // Schatten-Test über 3x3 Pixel gemittelt (weniger Farbrauschen; für die Spitzensuche). Vorher at(x, y) aufrufen.
        shadowAt(x, y) {
          if (!shadowAware || !useC || x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return false;
          let A = 0, Rr = 0, Uc = 0, Vc = 0, Ur = 0, Vr = 0, n = 0;
          for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
            const i = yy * w + xx, j = i + off;
            if (j < 0 || j >= w * h - w - 1 || (inv && inv[i])) continue;
            A += a[i]; Uc += cu[i]; Vc += cv[i];
            Rr += img[j] * k00 + img[j + 1] * k10 + img[j + w] * k01 + img[j + w + 1] * k11;
            Ur += ru[j] * k00 + ru[j + 1] * k10 + ru[j + w] * k01 + ru[j + w + 1] * k11;
            Vr += rv[j] * k00 + rv[j + 1] * k10 + rv[j + w] * k01 + rv[j + w + 1] * k11;
            n++;
          }
          if (n < 5) return false;
          A /= n; Rr /= n; Uc = Uc / n - uo - 128; Vc = Vc / n - vo - 128; Ur = Ur / n - 128; Vr = Vr / n - 128;
          const yb = (Rr + 8) * g - 8, k = (A + 8) / (yb + 8), cb2 = Ur * Ur + Vr * Vr;
          if (k >= 0.985) return false;
          if (yb < SH_DARK && cb2 < SH_CMIN2 * 2) return true;
          if (k <= SH_KMIN || cb2 < SH_CMIN2) return false;
          const q = (Uc * Ur + Vc * Vr) / cb2;
          const perp = Math.abs(Uc - q * Ur) + Math.abs(Vc - q * Vr);
          return q < 1.02 && perp < SH_RES + 0.1 * (Math.abs(Ur) + Math.abs(Vr)) && A - q * yb < SH_YP * Math.max(0.02, 1 - q);
        },
        // nur für Tests/Fehlersuche: Zwischenwerte der Schatten-Erkennung an Pixel i (vorher at(x, y) aufrufen)
        explain(i) {
          const j = i + off;
          const r = img[j] * k00 + img[j + 1] * k10 + img[j + w] * k01 + img[j + w + 1] * k11;
          const ur = ru ? ru[j] * k00 + ru[j + 1] * k10 + ru[j + w] * k01 + ru[j + w + 1] * k11 : 128;
          const vr = rv ? rv[j] * k00 + rv[j + 1] * k10 + rv[j + w] * k01 + rv[j + w + 1] * k11 : 128;
          const yb = (r + 8) * g - 8, k = (a[i] + 8) / (yb + 8), U = ur - 128, V = vr - 128, cb2 = U * U + V * V;
          const Uc = cu[i] - uo - 128, Vc = cv[i] - vo - 128, q = cb2 ? (Uc * U + Vc * V) / cb2 : null;
          const perp = q != null ? Math.abs(Uc - q * U) + Math.abs(Vc - q * V) : null;
          return { a: a[i], yb: +yb.toFixed(1), k: +k.toFixed(3), U: +U.toFixed(1), V: +V.toFixed(1), Uc: +Uc.toFixed(1), Vc: +Vc.toFixed(1), q: q != null ? +q.toFixed(3) : null, perp: perp != null ? +perp.toFixed(2) : null, yp: q != null && q < 1 ? +((a[i] - q * yb) / (1 - q)).toFixed(1) : null };
        },
        // Parameter für den 8x8-Block um (x, y) setzen
        at(x, y) {
          const nbx = x >> 3, nby = y >> 3;
          if (nbx === bx && nby === by) return;
          bx = nbx; by = nby;
          const cx = (nbx << 3) + 4, cy = (nby << 3) + 4;
          const [dx, dy] = self.motionAt(P, cx, cy);
          const ix = Math.floor(dx), iy = Math.floor(dy), fx = dx - ix, fy = dy - iy;
          off = iy * w + ix;
          k00 = (1 - fx) * (1 - fy); k10 = fx * (1 - fy); k01 = (1 - fx) * fy; k11 = fx * fy;
          [g, uo, vo] = N.at(cx, cy);
        },
        // lim (optional): [Helligkeit, Farbe] – liegt das Pixel darunter, ist es ohnehin "unverändert"; dann spart man
        // sich die Schatten-Prüfung (sie kann Werte nur verkleinern)
        pixel(i, limD, limC) {
          if (inv && inv[i]) return null;
          const j = i + off;
          if (j < 0 || j >= w * h - w - 1) return null;
          const r = img[j] * k00 + img[j + 1] * k10 + img[j + w] * k01 + img[j + w + 1] * k11;
          const band = mask[i] === 2 ? BAND * 2 : BAND; // Rand (Zahlenring, Halterungen): Bewegung dort ungenauer
          const tol = band * 0.5 * (Math.abs(gx[i]) + Math.abs(gy[i])) * g;
          let d = Math.abs(a[i] - ((r + 8) * g - 8)) - tol;
          if (d < 0) d = 0;
          let c = 0;
          if (useC) {
            const ur = ru[j] * k00 + ru[j + 1] * k10 + ru[j + w] * k01 + ru[j + w + 1] * k11;
            const vr = rv[j] * k00 + rv[j + 1] * k10 + rv[j + w] * k01 + rv[j + w + 1] * k11;
            c = Math.abs(cu[i] - uo - ur) + Math.abs(cv[i] - vo - vr) - band * gc[i];
            if (c < 0) c = 0;
            // Schatten (z. B. vom Pfeil selbst): dunkler, aber gleiche Farbe – die Farbanteile schrumpfen im selben
            // Verhältnis wie die Helligkeit. Ein Pfeil (silbern, grau, schwarz, farbiger Flight) verändert dagegen
            // die Farbe. Schatten zählen nicht als Pfeil, sonst läuft die Spitze in den Schatten hinein.
            // Unterscheidung über die "Helligkeit des verdeckenden Gegenstands": Teilweise Abdeckung durch etwas
            // Graues/Silbernes (Spitze, Barrel) senkt die Farbsättigung stärker als die Helligkeit; ein Schatten
            // (wie ein schwarzer Gegenstand) senkt beides gleich stark.
            if (shadowAware && d > 0 && !(limD !== undefined && d <= limD && c <= limC)) {
              const yb = (r + 8) * g - 8, k = (a[i] + 8) / (yb + 8);
              const U = ur - 128, V = vr - 128, cb2 = U * U + V * V;
              // dunkle, farblose Felder (schwarze Segmente): Pfeilteile sind dort heller – dunkler werden nur Schatten
              if (yb < SH_DARK && cb2 < SH_CMIN2 * 2 && k < 0.97) { d *= SH_KEEP; c *= SH_KEEP; return [d, c, 1]; }
              if (k > SH_KMIN && k < SH_KMAX && cb2 >= SH_CMIN2) {
                const Uc = cu[i] - uo - 128, Vc = cv[i] - vo - 128;
                const q = (Uc * U + Vc * V) / cb2; // verbliebener Farbanteil (Schatten: q ≈ k)
                const perp = Math.abs(Uc - q * U) + Math.abs(Vc - q * V) - band * gc[i];
                if (q < 0.98 && perp < SH_RES + 0.1 * (Math.abs(U) + Math.abs(V)) && a[i] - q * yb < SH_YP * (1 - q)) {
                  d *= SH_KEEP; c = perp > 0 ? perp * 0.5 : 0;
                  return [d, c, 1]; // als Schatten erkannt
                }
              }
            }
          }
          return [d, c];
        },
      };
    }

    // Unterschied Bild <-> Referenz.
    // bin  = deutlicher Unterschied (hier darf ein Pfeil beginnen)
    // weak = schwacher Unterschied (zum Wachsen bis in die dünne Spitze)
    diff(a, R, wantMask) {
      const { mask, w, h } = this;
      const T = this.threshold, TC = T * 0.75, TW = T * 0.5, TCW = TC * 0.55;
      const C = this.comparator(a, R);
      const bin = wantMask ? new Uint8Array(w * h) : null;
      const weak = wantMask ? new Uint8Array(w * h) : null;
      let count = 0;
      const BS = 8; // Normierung blockweise vorberechnen (8x8 Pixel)
      for (let y0 = 0; y0 < h; y0 += BS) for (let x0 = 0; x0 < w; x0 += BS) {
        C.at(x0, y0);
        const y1 = Math.min(h, y0 + BS), x1 = Math.min(w, x0 + BS);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const i = y * w + x;
          if (!mask[i]) continue;
          const p = C.pixel(i, TW, TCW);
          if (!p) continue;
          const dy = p[0], dc = p[1];
          if (dy > T || dc > TC) { count++; if (bin) bin[i] = 1; }
          if (weak && (dy > TW || dc > TCW)) weak[i] = 1;
        }
      }
      if (wantMask && this.exclude) {
        for (let i = 0; i < w * h; i++) if (this.exclude[i] && bin[i]) { bin[i] = 0; count--; }
      }
      // Bildrauschen schätzen (robust: Median der Abweichung an gleichmäßig verteilten Stellen, Pfeile sind wenige
      // Pixel) – die feinen Spitzen-Schwellen richten sich danach (gemittelte Bilder: kaum Rauschen)
      if (wantMask) C.noise = this.noiseOf(C);
      return { count, bin, weak, N: C.N, C };
    }

    // einfacher Bewegungsvergleich zum vorigen Bild
    motion(a, b) {
      const { mask, w, h } = this, T = this.threshold;
      let c = 0;
      for (let i = 0; i < w * h; i++) if (mask[i] === 1 && Math.abs(a[i] - b[i]) > T) c++;
      return c;
    }

    snapRef() { return this.cur ? makeRef(this.cur.slice(), this.w, this.h, false, this.cu && this.rgba ? { u: this.cu.slice(), v: this.cv.slice() } : null) : null; }

    // Neue Aufnahme beginnen (Scheibe leer)
    // Wird "Weiter" gedrückt, bevor die Pfeile gezogen sind, stecken sie noch in der Scheibe. Dann bleibt das
    // letzte Bild der LEEREN Scheibe gültig und die Erkennung wartet (ohne neue Würfe zu verpassen) aufs Ziehen.
    // Aktuelles großes Bild holen (bei der sparsamen Bewegungserkennung kann das letzte schon etwas älter sein)
    freshFrame() {
      if (this.lightGrab && this.video && this.video.videoWidth && this.w && this.ctx) { try { this.grab(); } catch (_) {} }
    }

    // Stellen der Pfeile einer Aufnahme (mm-Punkte) sehen wieder wie die leere Scheibe aus?
    spotsEmpty(points) {
      if (!points || !points.length || !this.emptyRef || !this.Hinv || !this.mask) return false;
      const ex = this.exclude; this.exclude = null;
      const e = this.diff(this.cur, this.emptyRef, true);
      this.exclude = ex;
      const { w, h } = this;
      let checked = 0;
      for (const pts of points) {
        let n = 0, empty = 0;
        for (const [bx, by] of pts) {
          const [u, v] = applyH(this.Hinv, bx, by);
          const x = Math.round(u * w - 0.5), y = Math.round(v * h - 0.5);
          if (x < 0 || y < 0 || x >= w || y >= h || !this.mask[y * w + x]) continue;
          n++;
          if (!e.bin[y * w + x]) empty++;
        }
        if (n < 8) continue;
        checked++;
        if (empty / n < 0.65) return false;
      }
      return checked > 0;
    }

    startTurn() {
      this.freshFrame();
      const prevPts = this.turnPts || [];
      this.turnDarts = 0;
      this.turnBlobs = [];
      this.turnPts = [];
      this.exclude = null;
      this.evaluated = true;
      this.phase = 'throw';
      if (!this.cur || !this.mask || !this.H) { this.ref = this.snapRef(); this.emptyRef = this.ref; this.awaitClear = false; return; }
      this.ensureGray();
      let dirty = this.emptyRef && this.diff(this.cur, this.emptyRef, false).count > this.minPx() * 3;
      // „Weiter“ von Hand nach dem Ziehen: Das Leer-Bild ist evtl. veraltet (Licht, Spuren), die Pfeile sind aber weg.
      // Dann NICHT auf ein Ziehen warten, das nie kommt – sonst klappt Auto-Weiter erst Runden später wieder.
      if (dirty && this.spotsEmpty(prevPts.concat(this.awaitClear ? this.oldPts || [] : []))) dirty = false;
      this.ref = this.snapRef();
      if (dirty) { this.awaitClear = true; this.oldPts = (this.oldPts || []).concat(prevPts); this.status('Pfeile ziehen …'); }
      else { this.emptyRef = this.ref; this.awaitClear = false; this.oldPts = null; }
    }

    // Aktuellen Zustand als Referenz übernehmen (z. B. nach manueller Eingabe)
    rebaseline() {
      this.freshFrame(); this.ensureGray();
      this.turnDarts = (this.turnDarts || 0) + 1; // manuell eingetragener Pfeil steckt evtl. in der Scheibe
      this.ref = this.snapRef();
      this.evaluated = true;
    }

    // ---------- Scheibe finden / nachführen ----------
    // opts.hint: [u, v] (0..1 im aktuellen Ausschnitt) – hier wurde auf die Mitte der Scheibe getippt
    // opts.prior: 4 Kalibrierpunkte (0..1) der letzten Kalibrierung – werden zuerst geprüft (schnell)
    // opts.any: auch unsichere Ergebnisse liefern (z. B. als Startpunkt fürs Anpassen von Hand)
    finderOpts(opts = {}) {
      const o = {};
      if (opts.hint) o.hint = [opts.hint[0] * this.w - 0.5, opts.hint[1] * this.h - 0.5];
      if (opts.prior) o.prior = this.toFinder(opts.prior);
      if (opts.mode != null) o.mode = opts.mode;
      return o;
    }
    finderResult(r, opts = {}) {
      if (!r || !r.pts) return null;
      if (!r.sure && !opts.any) return null;
      return { pts: this.fromFinder(r.pts), quality: r.quality, st: r.st, sure: !!r.sure, mode: r.mode || 0, how: r.how };
    }
    autoCalibrate(opts = {}) {
      this.freshFrame();
      if (!this.rgba || !this.w) return null;
      return this.finderResult(F.findBoard(this.rgba, this.w, this.h, this.finderOpts(opts)), opts);
    }
    // Wie autoCalibrate, aber im Hintergrund (Worker). Ändert sich währenddessen der Ausschnitt, werden die Punkte
    // umgerechnet; ändert sich der Kamera-Zoom, ist das Ergebnis veraltet (null).
    autoCalibrateAsync(opts = {}) {
      this.freshFrame();
      if (!this.rgba || !this.w) return Promise.resolve(null);
      const w = this.w, h = this.h, v = Object.assign({}, this.view), hz = this.hz;
      const fo = this.finderOpts(opts);
      this.searchN = (this.searchN || 0) + 1;
      const finish = (r, ms) => {
        if (ms != null) this.searchMs = ms;
        if (!r || !r.pts || (!r.sure && !opts.any)) return null;
        if (this.hz !== hz) return null; // Kamera-Zoom geändert: Bild passt nicht mehr
        const v2 = this.view;
        const pts = r.pts.map(([x, y]) => {
          const fx = v.x + ((x + 0.5) / w) * v.w, fy = v.y + ((y + 0.5) / h) * v.h;
          return [(fx - v2.x) / v2.w, (fy - v2.y) / v2.h];
        });
        if (pts.some(([a, b]) => a < -0.2 || a > 1.2 || b < -0.2 || b > 1.2)) return null;
        if (r.sure) { this.searchOk = (this.searchOk || 0) + 1; this.searchLastQ = r.quality; this.searchLastSt = r.st; }
        return { pts, quality: r.quality, st: r.st, sure: !!r.sure, mode: r.mode || 0, how: r.how };
      };
      const W = finderWorker();
      if (!W) {
        const t0 = Date.now();
        return Promise.resolve(finish(F.findBoard(this.rgba, w, h, fo), Date.now() - t0));
      }
      const buf = new Uint8ClampedArray(this.rgba).buffer; // Kopie – das Bild hier wird weiter benutzt
      const t0 = Date.now();
      let timer;
      const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Zeitüberschreitung')), 15000); });
      return Promise.race([W.run(buf, w, h, fo), timeout]).then(({ r, ms }) => { clearTimeout(timer); fwErrors = 0; return finish(r, ms); }, (e) => {
        clearTimeout(timer);
        this.searchErr = String((e && e.message) || e).slice(0, 80);
        if (++fwErrors >= 2) { fwFailed = true; fw = null; }
        if (!this.rgba || this.w !== w) return null;
        return finish(F.findBoard(this.rgba, w, h, fo), Date.now() - t0);
      });
    }
    // Wie gut passt das Schwarz/Creme-Muster der Scheibe zur Kalibrierung? (0 = gar nicht … ~0,6 = sehr gut)
    // Unabhängig von Farben und Licht – damit wird erkannt, ob das Handy bewegt wurde.
    patternScore(ptsNorm) {
      if (!this.w || !(ptsNorm || this.calib)) return 0;
      this.ensureGray();
      if (!this.cur) return 0;
      const Hpx = solveH(CAL_DST, this.toFinder(ptsNorm || this.calib));
      return Hpx ? F.structScore(this.cur, this.w, this.h, Hpx) : 0;
    }

    // BoardFinder rechnet mit Pixelmitten auf ganzen Zahlen (Pixel x = Koordinate x), normiert gilt die Mitte von
    // Pixel x bei (x + 0,5) / Breite. Ohne diese halbe Pixel Korrektur lag die Kalibrierung ~0,3–0,5 mm daneben.
    toFinder(ptsNorm) { return ptsNorm.map(([u, v]) => [u * this.w - 0.5, v * this.h - 0.5]); }
    fromFinder(pts) { return pts.map(([x, y]) => [(x + 0.5) / this.w, (y + 0.5) / this.h]); }

    refineCalibration(ptsNorm) {
      if (!this.rgba || !this.w) return null;
      const maps = F.colorMaps(this.rgba, this.w, this.h, this.colorMode || 0);
      const r = F.refine(maps, this.toFinder(ptsNorm), { search: 8, edges: true });
      return { pts: this.fromFinder(r.pts), quality: r.quality };
    }
    // Wie refineCalibration, probiert aber alle Farbaufbereitungen (normal, kräftiger, mit Weißabgleich) –
    // für von Hand gesetzte Punkte bei warmem oder schwachem Licht. Liefert zusätzlich mode.
    refineCalibrationBest(ptsNorm) {
      this.freshFrame();
      if (!this.rgba || !this.w) return null;
      let best = null;
      for (const mode of [this.colorMode || 0, 0, 1, 2]) {
        if (best && best.tried && best.tried.includes(mode)) continue;
        const maps = F.colorMaps(this.rgba, this.w, this.h, mode);
        const r = F.refine(maps, this.toFinder(ptsNorm), { search: 8, edges: true });
        const tried = best ? best.tried.concat(mode) : [mode];
        if (!best || r.quality > best.quality) best = { pts: this.fromFinder(r.pts), quality: r.quality, mode, tried };
        else best.tried = tried;
        if (best.quality > 0.35) break;
      }
      return best && { pts: best.pts, quality: best.quality, mode: best.mode };
    }

    // Die 20 richtig setzen (siehe BoardFinder.chooseRotation). ptsNorm/prevNorm: normierte Bildpunkte (0..1)
    orientPts(ptsNorm, opts = {}) {
      const { w, h } = this, vw = this.view;
      if (!w) return { pts: ptsNorm, how: 'none' };
      const px = ptsNorm.map(([u, v]) => [u * w, v * h]);
      const pp = [((0.5 - vw.x) / vw.w) * w, ((0.5 - vw.y) / vw.h) * h];
      const fGuess = this.fGuess();
      const prevDir = opts.prev ? F.dirOf20(opts.prev.map(([u, v]) => [u * w, v * h])) : null;
      const r = F.chooseRotation(px, w, h, { upAngle: opts.upAngle, prevDir, pp, fGuess });
      return { pts: r.pts.map(([x, y]) => [x / w, y / h]), how: r.how };
    }

    // Prüft die Lage der Scheibe und passt die Kalibrierung an, wenn die Kamera etwas verrutscht ist.
    // Nur wenn die neue Lage klar besser passt (Farben UND Schwarz/Creme-Muster). Passt nichts gut (blasse Farben,
    // jemand steht davor, Licht geändert), bleibt die Kalibrierung, wie sie ist – es wird weiter gezählt.
    // (Bis 2.9: unter einer Farbpassung von 0,12 galt die Scheibe als „verloren“ und es wurde gar nichts mehr gezählt.)
    // fresh: Scheibe war ruhig und ausgewertet -> danach Referenz frisch übernehmen
    realign(search, fresh) {
      if (!this.rgba || !this.calib || !this.w) return null;
      this.ensureGray();
      const { w, h } = this;
      const old = this.toFinder(this.calib);
      const maps = F.colorMaps(this.rgba, w, h, this.colorMode || 0);
      const r = F.refine(maps, old, { search });
      this.quality = Math.max(r.quality, r.startScore);
      const moved = Math.max(...r.pts.map((p, i) => Math.hypot(p[0] - old[i][0], p[1] - old[i][1])));
      if (!(moved > 0.8 && r.quality > r.startScore + 0.01 && r.quality >= 0.04)) return { moved: 0 };
      const stOld = F.structScore(this.cur, w, h, solveH(CAL_DST, old)), stNew = F.structScore(this.cur, w, h, solveH(CAL_DST, r.pts));
      if (!(stNew >= stOld - 0.02 && (stNew >= 0.2 || r.quality >= MIN_QUALITY))) return { moved: 0 };
      // Kamera hat sich bewegt: neue Lage zusätzlich über die Ringkanten fein anpassen (nur dann – kostet etwas Zeit)
      const e = F.edgeRefine(maps, r.pts);
      if (e) r.pts = e.pts;
      // Referenzbilder immer mitnehmen: Das Bild der LEEREN Scheibe darf nicht durch ein Bild mit noch steckenden
      // Pfeilen ersetzt werden.
      this.setCalibration(this.fromFinder(r.pts), true);
      if (!this.ref) { this.ref = this.snapRef(); if (!this.emptyRef || !this.dartsIn()) this.emptyRef = this.ref; }
      // Hat sich auf der Scheibe nichts geändert, Referenz gleich frisch übernehmen (exakter als umgerechnet)
      else if (fresh || this.diff(this.cur, this.ref, false).count < this.minPx()) {
        const same = this.emptyRef === this.ref;
        this.ref = this.snapRef();
        if (same) this.emptyRef = this.ref;
        this.exclude = null;
      }
      this.prevSm = this.sm ? this.sm.slice() : null;
      this.cb.onRealign && this.cb.onRealign({ moved, quality: r.quality, calib: this.calib });
      return { moved };
    }

    // Steht das Handy noch so wie bei der Kalibrierung? Prüft das Schwarz/Creme-Muster (unabhängig von Farben/Licht).
    // Passt es zweimal hintereinander deutlich schlechter als direkt nach dem Kalibrieren, gilt die Kalibrierung als
    // ungültig (Handy bewegt oder Scheibe lange verdeckt): dann wird nicht gezählt, bis sie wieder passt bzw. neu
    // eingerichtet wurde. Liefert der Muster-Wert schon beim Kalibrieren nichts (ungewöhnliche Scheibe), nie.
    placementCheck() {
      if (!this.H || !this.w || !this.rgba) return;
      const st = this.patternScore();
      this.lastSt = st;
      if (this.st0 == null) { if (!this.lost) this.st0 = st; return; }
      if (!this.lost && !this.dartsIn()) this.st0 = Math.max(this.st0 * 0.995, st); // folgt langsam besserem Licht
      if (this.st0 < 0.15) { this.badN = 0; return; }
      const bad = st < Math.max(0.1, 0.45 * this.st0);
      if (!this.lost) {
        if (bad && this.phase !== 'pull') {
          // mindestens 2 Prüfungen über 3 s – wer nur kurz vor der Scheibe vorbeigeht, löst nichts aus
          if (!this.badN) this.badSince = Date.now();
          if (++this.badN >= 2 && Date.now() - this.badSince >= 3000) {
            this.lost = true; this.lostAt = Date.now();
            this.status('Handy bewegt? Die Scheibe passt nicht mehr zum Raster');
            this.cb.onLost && this.cb.onLost();
          }
        } else this.badN = 0;
      } else if (st >= 0.7 * this.st0) {
        // passt wieder (z. B. stand nur jemand davor): weiter zählen
        this.lost = false; this.badN = 0;
        this.ref = this.snapRef();
        if (!this.emptyRef || !this.dartsIn()) this.emptyRef = this.ref;
        this.status('Bereit');
        this.cb.onFound && this.cb.onFound();
      }
    }

    minPx() { return Math.max(20, this.boardPx * 0.0005); }

    // Stecken (vermutlich) noch Pfeile dieser Aufnahme in der Scheibe?
    dartsIn() { return !!(this.turnDarts || this.awaitClear || this.phase === 'pull' || (this.emptyRef && this.ref && this.emptyRef !== this.ref)); }

    // Punkte (in mm auf der Scheibe) eines erkannten Pfeils merken – damit wir später prüfen können, ob er gezogen ist.
    // Scheibenkoordinaten überstehen ein Nachführen der Kalibrierung.
    rememberDart(pix) {
      if (!this.H || !pix || !pix.length) return;
      const step = Math.max(1, Math.floor(pix.length / 260)), pts = [];
      for (let k = 0; k < pix.length; k += step) {
        const p = pix[k];
        pts.push(applyH(this.H, ((p % this.w) + 0.5) / this.w, (((p / this.w) | 0) + 0.5) / this.h));
      }
      (this.turnPts || (this.turnPts = [])).push(pts);
    }

    // Sind alle Pfeile gezogen? Robust gegen langsame Lichtänderungen, leichtes Wackeln und kurz verdeckte Scheibe:
    //  a) das Bild gleicht (fast) der leeren Scheibe, ODER
    //  b) es ist der leeren Scheibe viel ähnlicher als dem Bild mit den Pfeilen, ODER
    //  c) an allen Stellen, an denen Pfeile erkannt wurden, sieht die Scheibe wieder leer aus.
    clearedCheck(points = this.turnPts, relative = true) {
      if (!this.emptyRef || !this.ref) return { cleared: false };
      const minPx = this.minPx();
      const ex = this.exclude; this.exclude = null; // alte Pfeilbereiche hier NICHT ausblenden – genau die prüfen wir
      const e = this.diff(this.cur, this.emptyRef, true);
      const r = this.emptyRef === this.ref ? e : this.diff(this.cur, this.ref, true);
      this.exclude = ex;
      const out = { cleared: false, e, r, how: '' };
      if (e.count < minPx * 2) { out.cleared = true; out.how = 'leer'; return out; }
      if (relative && r !== e && r.count >= minPx * 3 && e.count < r.count * 0.35) { out.cleared = true; out.how = 'relativ'; return out; }
      const known = points || [];
      if (known.length && (points !== this.turnPts || known.length >= (this.turnDarts || 0))) {
        const { w, h } = this;
        let allGone = true;
        for (const pts of known) {
          let n = 0, empty = 0, moved = 0;
          for (const [bx, by] of pts) {
            const [u, v] = applyH(this.Hinv, bx, by);
            const x = Math.round(u * w - 0.5), y = Math.round(v * h - 0.5);
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            const i = y * w + x;
            if (!this.mask[i]) continue;
            n++;
            if (!e.bin[i]) empty++;
            if (r.bin[i]) moved++;
          }
          if (n < 8) continue; // Pfeil liegt außerhalb des Bildes – zählt nicht dagegen
          const fe = empty / n, fm = moved / n;
          if (!(fe >= 0.7 || (fe >= 0.45 && fm >= 0.6))) { allGone = false; break; }
        }
        if (allGone && (relative ? e.count < Math.max(r.count * 1.5, minPx * 12) : e.count < minPx * 12)) { out.cleared = true; out.how = 'pfeile'; return out; }
      }
      return out;
    }

    // Scheibe ist frei: neue Referenzen, Zustand der Aufnahme zurücksetzen
    markCleared() {
      this.ref = this.snapRef();
      this.emptyRef = this.ref;
      this.awaitClear = false;
      this.turnBlobs = []; this.turnPts = []; this.oldPts = null; this.exclude = null; this.turnDarts = 0;
    }

    tick() {
      if (!this.ensureSize()) return;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!this.H) { if ((this.noCalN = (this.noCalN || 0) + 1) % 3 === 1) this.grab(); return; } // nur für die Scheibensuche
      if (!this.mask) this.buildMask();
      const light = this.lightGrab && this.prevSm && this.rgba;
      if (light) this.grabSmall(); else { this.grab(); this.makeSmall(); }
      if (!this.prevSm) {
        this.prevSm = this.sm.slice();
        this.ensureGray();
        if (this.autoTrack && !this.skipRealignOnce) this.realign(40); // Lage seit dem letzten Mal geprüft
        this.skipRealignOnce = false;
        if (this.freshAfterView) {
          this.freshAfterView = false;
          const noDarts = !this.turnDarts;
          this.ref = this.snapRef();
          if (noDarts || !this.emptyRef) this.emptyRef = this.ref;
          this.exclude = null;
        }
        if (!this.ref) { this.ref = this.snapRef(); this.emptyRef = this.ref; }
        return;
      }
      if (!this.ref) { this.ensureGray(); this.ref = this.snapRef(); this.emptyRef = this.ref; }
      const motion = this.motionSmall();
      this.prevSm.set(this.sm);
      if (motion > Math.max(40, this.boardPx * 0.0015)) {
        this.stable = 0;
        this.avgN = 0;
        this.evaluated = false;
        this.status('Bewegung …');
        this.perf(t0);
        return;
      }
      this.stable++;
      // Graubild + Mittelung nur, wenn bald ausgewertet wird (spart Rechenzeit)
      // Sicherheitsprüfung (Pfeil ohne erkannte Bewegung?): anfangs alle 8, bei lange ruhiger Scheibe alle 16 Bilder.
      // Ein normaler Wurf löst ohnehin Bewegung aus und wird sofort ausgewertet.
      const P = this.evaluated && this.stable > 40 && this.lightGrab ? 16 : 8;
      const phase8 = this.stable % P;
      const trackEvery = this.phase === 'idle' ? this.trackEvery * 2 : this.trackEvery;
      const needFull = !this.evaluated || phase8 >= P - 3 || phase8 === 0 || this.stable < 4 ||
        (this.lost && this.stable % 10 === 0) || this.stable % 12 === 6 || (this.autoTrack && this.stable % trackEvery === 0);
      if (light && needFull) this.grab(); // jetzt ist es ruhig: das große Bild holen
      if (!needFull) { this.perf(t0); return; }
      if (!this.evaluated || phase8 >= P - 3 || phase8 === 0) {
        if (this.evaluated && phase8 === P - 3) this.avgN = 0;
        this.ensureGray();
        this.accumulate();
      }
      if (this.stable < 4) { this.perf(t0); return; }
      if (!this.evaluated) { this.evaluated = true; this.useAverage(); this.evaluate(); this.perf(t0); return; }
      if (this.lost && this.stable % 10 === 0) { if (this.autoTrack) this.realign(60); this.placementCheck(); return; }
      if (this.stable % 12 === 6) { this.placementCheck(); if (this.lost) return; }
      if (this.autoTrack && this.stable % trackEvery === 0) { this.realign(12, true); return; }
      // zur Sicherheit regelmäßig nachsehen, falls ein Pfeil ohne erkannte Bewegung dazugekommen ist
      if (phase8 === 0) { this.useAverage(); this.evaluate(); }
      this.perf(t0);
    }

    // Rechenzeit beobachten: ist das Handy zu langsam, Auflösung schrittweise senken
    perf(t0) {
      if (typeof performance === 'undefined' || !this.video) return;
      const dt = performance.now() - t0;
      this.tickMs = this.tickMs == null ? dt : this.tickMs * 0.95 + dt * 0.05;
      this.perfN = (this.perfN || 0) + 1;
      if (this.perfN > 40 && this.tickMs > 75 && this.procW > this.minProcW && !this.turnDarts) {
        this.procW = Math.max(this.minProcW, Math.round((this.w * 0.8) / 8) * 8);
        this.perfN = 0; this.tickMs = null;
        this.cb.onResolution && this.cb.onResolution(this.procW);
      }
    }

    // Ruhige Bilder mitteln (gleitend über ~6 Bilder): weniger Rauschen -> dünne Spitze klarer, Sub-Pixel genauer
    accumulate() {
      const n = this.w * this.h;
      if (!this.avgY || this.avgY.length !== n) { this.avgY = new Float32Array(n); this.avgU = new Float32Array(n); this.avgV = new Float32Array(n); this.avgN = 0; }
      const k = 1 / Math.min(6, (this.avgN || 0) + 1);
      const Y = this.avgY, U = this.avgU, V = this.avgV, a = this.cur, u = this.cu, v = this.cv;
      if (!this.avgN) { for (let i = 0; i < n; i++) { Y[i] = a[i]; U[i] = u[i]; V[i] = v[i]; } }
      else for (let i = 0; i < n; i++) { Y[i] += (a[i] - Y[i]) * k; U[i] += (u[i] - U[i]) * k; V[i] += (v[i] - V[i]) * k; }
      this.avgN = (this.avgN || 0) + 1;
    }

    useAverage() {
      if (this.averaging === false || !this.avgN || this.avgN < 2 || !this.avgY || this.avgY.length !== this.cur.length) return;
      const n = this.cur.length, Y = this.avgY, U = this.avgU, V = this.avgV, a = this.cur, u = this.cu, v = this.cv;
      for (let i = 0; i < n; i++) { a[i] = Y[i] + 0.5; u[i] = U[i] + 0.5; v[i] = V[i] + 0.5; }
    }

    status(s) {
      if (s !== this.lastStatus) { this.lastStatus = s; this.cb.onStatus && this.cb.onStatus(s); }
    }

    // Verrutschte Kamera: viele Änderungen genau auf Kanten der Referenz, verteilt über die ganze Scheibe
    slipLikely(d) {
      const { w, h } = this, R = this.ref.img, bin = d.bin;
      let n = 0, edge = 0;
      const regions = new Set();
      for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        if (!bin[i]) continue;
        n++;
        if (Math.abs(R[i + 1] - R[i - 1]) + Math.abs(R[i + w] - R[i - w]) > 50) edge++;
        regions.add(((x * 4) / w | 0) + 4 * ((y * 4) / h | 0));
      }
      // ein Pfeil betrifft 1–3 Bildregionen; Verrutschen erzeugt Kantenänderungen fast überall
      return n > 0 && ((regions.size >= 6 && edge > 0.3 * n) || (regions.size >= 4 && edge > 0.55 * n));
    }

    // ---------- Pfeile aus dem Unterschiedsbild ----------
    // Fasst Flecken zusammen, die auf einer gemeinsamen Linie liegen (Spitze, Barrel, Flight erscheinen oft getrennt)
    groupDarts(d) {
      const { w, h } = this;
      const comps = components(dilate(d.bin, w, h), w, h, 3).map((pix) => pix.filter((p) => d.bin[p])).filter((p) => p.length >= 2);
      const R = this.ref.img;
      const info = comps.map((c) => {
        let cx = 0, cy = 0, inner = 0, edge = 0;
        for (const p of c) {
          cx += p % w; cy += (p / w) | 0;
          if (this.radius[p] < SEED_R / 2) inner++;
          if (p > w && p < w * h - w && Math.abs(R[p + 1] - R[p - 1]) + Math.abs(R[p + w] - R[p - w]) > 50) edge++;
        }
        // dünner Saum fast nur auf Kanten der Referenz = Rest einer minimalen Bewegung, kein Pfeil
        return { cx: cx / c.length, cy: cy / c.length, inner, artifact: edge > 0.6 * c.length };
      });
      const used = info.map((x) => x.artifact);
      const groups = [];
      const minPx = this.minPx();
      const mem = this.scratch && this.scratch.length === w * h ? this.scratch : (this.scratch = new Uint8Array(w * h));
      for (let s = 0; s < comps.length; s++) {
        // ein Pfeil muss (zumindest teilweise) auf der Scheibe liegen – Befestigungen/Wand außen starten nichts
        if (used[s] || comps[s].length < minPx * 0.4 || info[s].inner < 3) continue;
        used[s] = true;
        let pix = comps[s].slice();
        let axis = null;
        for (let guard = 0; guard < 5; guard++) {
          const P = pca(pix, w);
          const sc = this.scaleAt(P.mx, P.my);
          // erwartete Pfeilrichtung (Spitze -> Flight): gelernt, sonst aus dem Kameramodell
          let fl = null, expLen = 110 * sc, sure = false;
          {
            const e = this.flightAt(P.mx, P.my, 110), el = e ? Math.hypot(e[0], e[1]) : 0;
            if (el > 3) { fl = [e[0] / el, e[1] / el]; expLen = el; }
            const L = this.fieldDirAt(P.mx, P.my);
            if (L) { fl = L; sure = true; }
          }
          // Achse: Gerade mit der meisten Unterstützung durch dünne Teile (Spitze/Barrel/Schaft) – auch aus
          // getrennten Stücken in der Nähe. So zieht ein großer Flight-Fleck die Richtung nicht weg.
          const D = Math.max(expLen * 1.4, 150 * sc) + 10;
          const near = [];
          for (let k = 0; k < comps.length; k++) {
            if (used[k] || Math.hypot(info[k].cx - P.mx, info[k].cy - P.my) > D) continue;
            near.push(k);
          }
          const all = near.length ? pix.concat(...near.map((k) => comps[k])) : pix;
          const H = houghAxis(all, pix.length, w, h, mem, sure ? fl : null);
          let dir, ctr, angTol;
          if (H) { dir = H.d; ctr = H.o; angTol = 0.1; axis = H; }
          else {
            const measured = (P.l1 > 2.5 * P.l2 && pix.length >= 30) || !fl;
            if (measured) { const A = fitAxis(pix, w); dir = A.d; ctr = A.o; } else dir = fl;
            ctr = ctr || [P.mx, P.my];
            angTol = measured ? 0.14 : 0.4;
          }
          if (fl && dir[0] * fl[0] + dir[1] * fl[1] < 0) dir = [-dir[0], -dir[1]]; // +Richtung = Richtung Flight
          let tmin = Infinity, tmax = -Infinity;
          for (const p of pix) { const t = ((p % w) - ctr[0]) * dir[0] + (((p / w) | 0) - ctr[1]) * dir[1]; if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
          // Korridor entlang der Achse: Teile desselben Pfeils (Spitze, Barrel, Flight) liegen höchstens eine Pfeillänge
          // entfernt. Richtung Spitze nur ein Stück (sichtbare Spitze + Barrel), wenn die Richtung sicher ist.
          const reach = Math.max(expLen * 1.2, 40 * sc);
          const tipReach = sure ? Math.max(40 * sc, 0.5 * expLen) : reach;
          const lo = Math.min(tmin - tipReach, tmax - reach) - 4, hi = Math.max(tmax + 20 * sc, tmin + reach) + 4;
          const perp = (t) => 5 * sc + 3 + (t > tmax ? Math.min(25 * sc, (angTol + 0.12) * (t - tmax)) : t < tmin ? Math.min(25 * sc, angTol * (tmin - t)) : 0);
          let changed = false;
          for (let k = 0; k < comps.length; k++) {
            if (used[k]) continue;
            // nächster Punkt des Teils zur Achse (nicht nur der Schwerpunkt: kleine Spitzen-Stücke liegen oft schief)
            let ok = false;
            const c = comps[k], step = Math.max(1, Math.floor(c.length / 40));
            for (let j = 0; j < c.length && !ok; j += step) {
              const x = c[j] % w, y = (c[j] / w) | 0;
              const t = (x - ctr[0]) * dir[0] + (y - ctr[1]) * dir[1], q = Math.abs(-(x - ctr[0]) * dir[1] + (y - ctr[1]) * dir[0]);
              if (t > lo && t < hi && q < perp(t)) ok = true;
            }
            if (ok) { used[k] = true; pix = pix.concat(c); changed = true; }
          }
          if (!changed) break;
        }
        if (axis) pix.axis = axis;
        groups.push(pix);
      }
      return groups.sort((a, b) => b.length - a.length);
    }

    // Prüft, ob ein Fleck wie ein Pfeil aussieht, und bestimmt die Spitze
    analyze(seedPix, d) {
      const { w, h } = this;
      // nur entlang der Pfeilachse wachsen (sonst läuft es an Drähten/Ringkanten quer über die Scheibe)
      const mem = this.scratch && this.scratch.length === w * h ? this.scratch : (this.scratch = new Uint8Array(w * h));
      const ax0 = seedPix.axis || fitAxis(seedPix, w);
      let s0 = Infinity, s1 = -Infinity;
      for (const p of seedPix) { const t = ((p % w) - ax0.o[0]) * ax0.d[0] + (((p / w) | 0) - ax0.o[1]) * ax0.d[1]; if (t < s0) s0 = t; if (t > s1) s1 = t; }
      const sc0 = this.scaleAt(ax0.o[0], ax0.o[1]);
      const reach = 12 * sc0 + 4, side = 8 * sc0 + 3;
      const allow = (x, y) => {
        const t = (x - ax0.o[0]) * ax0.d[0] + (y - ax0.o[1]) * ax0.d[1], q = Math.abs(-(x - ax0.o[0]) * ax0.d[1] + (y - ax0.o[1]) * ax0.d[0]);
        return t > s0 - reach && t < s1 + reach && q < side;
      };
      const pix = grow(seedPix, d.weak, w, h, seedPix.length * 2 + 200, allow);
      const ax = seedPix.axis ? refineAxis(pix, w, seedPix.axis.o, seedPix.axis.d, thinWeights(pix, w, h, mem)) : fitAxis(pix, w);
      let dir = ax.d;
      // Längen entlang der Achse
      let tmin = Infinity, tmax = -Infinity;
      for (const p of pix) { const t = ((p % w) - ax.o[0]) * dir[0] + (((p / w) | 0) - ax.o[1]) * dir[1]; if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
      const L = tmax - tmin;
      const cx = ax.o[0] + dir[0] * (tmin + tmax) / 2, cy = ax.o[1] + dir[1] * (tmin + tmax) / 2;
      const sc = this.scaleAt(cx, cy);
      const width = pix.length / Math.max(1, L);
      // erwartete Länge eines Pfeils an dieser Stelle (Kameramodell, Pfeil ~ senkrecht)
      let flight = null, expLen = 110 * sc, ptPx = 16 * sc;
      const learned = this.fieldDirAt(cx, cy);
      {
        const e = this.flightAt(cx, cy, 110);
        if (e) { expLen = Math.hypot(e[0], e[1]); if (expLen > 3) flight = [e[0] / expLen, e[1] / expLen]; }
      }
      // --- Plausibilität ---
      if (L < 5 * sc && pix.length < 60) return { reject: 'zu klein' };
      // (ein Pfeil ist ~15 cm lang; je nach Blickwinkel im Bild bis ~200 mm x Maßstab – Kameramodell kann daneben liegen)
      if (L > Math.max(1.3 * expLen + 60 * sc + 12, 200 * sc)) return { reject: 'zu lang' };
      if (width > 40 * sc + 4) return { reject: 'zu breit' };
      // Kanten-Artefakt (z. B. Befestigung minimal verschoben): dünn und fast nur auf starken Kanten der Referenz
      if (width < 2.2) {
        let edge = 0;
        const R = this.ref.img;
        for (const p of seedPix) {
          const x = p % w, y = (p / w) | 0;
          if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
          if (Math.abs(R[p + 1] - R[p - 1]) + Math.abs(R[p + w] - R[p - w]) > 60) edge++;
        }
        if (edge > 0.6 * seedPix.length) return { reject: 'Kante' };
      }
      // --- Richtung: Spitze am Ende Richtung Scheibe ---
      let tipLow; // true: Spitze am Ende mit kleinem t
      // Form: der Flight ist das breite Ende, die Spitze das schmale
      const band = 0.25 * L;
      const cnt = (lo, hi) => { let k = 0; for (const p of pix) { const t = ((p % w) - ax.o[0]) * dir[0] + (((p / w) | 0) - ax.o[1]) * dir[1]; if (t >= lo && t <= hi) k++; } return k; };
      const nLow = cnt(tmin, tmin + band), nHigh = cnt(tmax - band, tmax);
      const shapeTipLow = nLow <= nHigh;
      const shapeRatio = (Math.max(nLow, nHigh) + 1) / (Math.min(nLow, nHigh) + 1);
      const shapeConf = shapeRatio >= 1.8 && L >= 28 * sc;
      // sehr eindeutige Form eines ganzen Pfeils (dünne Spitze, breiter Flight) schlägt eine noch junge gelernte Richtung
      const shapeStrong = shapeRatio >= 2.5 && L >= 0.6 * expLen && L >= 28 * sc;
      const dotL = learned ? dir[0] * learned[0] + dir[1] * learned[1] : 0;
      const dotM = flight ? dir[0] * flight[0] + dir[1] * flight[1] : 0;
      let by = 'form';
      if (this.tipMode === 'lowest' || this.tipMode === 'highest') {
        const yLow = ax.o[1] + dir[1] * tmin, yHigh = ax.o[1] + dir[1] * tmax;
        tipLow = this.tipMode === 'lowest' ? yLow > yHigh : yLow < yHigh; by = 'einstellung';
      } else if (learned && Math.abs(dotL) > 0.3 && !(shapeStrong && (dotL > 0) !== shapeTipLow && this.field.fit.n < 10)) { tipLow = dotL > 0; by = 'gelernt'; } // Flight in +Richtung -> Spitze bei tmin
      else if (shapeConf) tipLow = shapeTipLow;
      else if (flight && Math.abs(dotM) > 0.35) { tipLow = dotM > 0; by = 'modell'; }
      else tipLow = shapeTipLow;
      this.lastBy = by;
      const s = tipLow ? -1 : 1; // Laufrichtung zur Spitze
      // Front: äußerster Punkt nahe der Achse
      let front = tipLow ? Infinity : -Infinity;
      for (const p of pix) {
        const x = p % w, y = (p / w) | 0;
        const t = (x - ax.o[0]) * dir[0] + (y - ax.o[1]) * dir[1], q = Math.abs(-(x - ax.o[0]) * dir[1] + (y - ax.o[1]) * dir[0]);
        if (q > 2.5) continue;
        if (tipLow ? t < front : t > front) front = t;
      }
      if (!Number.isFinite(front)) front = tipLow ? tmin : tmax;
      // --- Spitze verlängern: entlang der Achse weitersuchen, solange sich das Bild (schwach) unterscheidet ---
      if (this.cam) {
        const fx = ax.o[0] + dir[0] * front, fy = ax.o[1] + dir[1] * front;
        const [bx, by] = applyH(this.H, (fx + 0.5) / w, (fy + 0.5) / h);
        ptPx = Math.hypot(...this.cam.flightDir(bx, by, 18));
      }
      const [ext, lat] = this.extendTip(ax.o, dir, front, s, d.C, Math.max(6, 1.7 * ptPx + 4));
      const hitOld = this.tipHitOld;
      // Sub-Pixel: Ende der Spitze dort, wo der Unterschied auf die Hälfte des Spitzen-Kontrasts abfällt
      let tipT = this.refineTip(ax.o, dir, front + s * ext, lat, s, d.C);
      if (this.traceTip) this.lastTipInfo = { o: ax.o, dir, front, s, ext, lat, tipT, C: d.C };
      // Spitze von einem älteren Pfeil verdeckt (oder dahinter versteckt) und der sichtbare Pfeil deutlich kürzer als
      // sonst: Spitze über die gelernte Pfeillänge vom Flight-Ende aus schätzen (unsicher markieren)
      let unsure = false;
      const fit = this.field && this.field.fit, farT = tipLow ? tmax : tmin;
      if (hitOld && fit && fit.L && fit.n >= 4) {
        const Lfull = fit.L / this.sensorPerPx();
        if (Math.abs(farT - tipT) < 0.85 * Lfull) {
          const est = farT + s * 0.97 * Lfull; // vom Flight-Ende aus die übliche Pfeillänge Richtung Spitze
          if ((est - tipT) * s > 0) { tipT = est; unsure = true; } // nur nach vorn verschieben
        }
      }
      const Ltip = Math.abs(farT - tipT); // Länge Flight-Ende bis Spitze (zum Lernen)
      const tx = ax.o[0] + dir[0] * tipT - dir[1] * lat, ty = ax.o[1] + dir[1] * tipT + dir[0] * lat;
      this.lastAnalyze = (this.lastAnalyze || '') + ` [n=${pix.length} L=${L.toFixed(0)} exp=${expLen.toFixed(0)} front=${(ax.o[0] + dir[0] * front).toFixed(0)},${(ax.o[1] + dir[1] * front).toFixed(0)} ext=${ext.toFixed(1)}/${Math.max(6, 1.7 * ptPx + 4).toFixed(0)} tip=${tx.toFixed(0)},${ty.toFixed(0)}]`;
      // eindeutige Form (und nicht im Widerspruch zum Gelernten) -> echte Richtung merken
      const learnable = shapeConf && by !== 'einstellung' && shapeTipLow === tipLow;
      const shapeFlight = shapeTipLow ? [dir[0], dir[1]] : [-dir[0], -dir[1]]; // Spitze -> Flight laut Form
      return { tip: [tx, ty], tipDir: [dir[0] * s, dir[1] * s], pix, L, Ltip, width, expLen, ext, sc, by, learnable, shapeConf, shapeFlight, unsure };
    }

    // Unterschied an einer beliebigen (Sub-Pixel-)Stelle, bilinear aus den 4 Nachbarpixeln
    // Spitzen-Schwellen: Helligkeit sehr fein (nach dem Mitteln über mehrere Bilder kaum Rauschen; Kanten der Scheibe
    // sind über die Bewegungs-Toleranz schon herausgerechnet), Farbe gröber (Handy-Video speichert Farbe unschärfer).
    // Bei verrauschtem Bild entsprechend höher (sonst läuft die Spitze ins Rauschen hinaus).
    tipNorm(C) {
      const n = C && C.noise ? C.noise : [0, 0];
      return [Math.max(this.tipTL ?? 2.5, 3.2 * n[0]), Math.max(this.tipTC ?? 6, 3.2 * n[1])];
    }

    // Rauschen (Helligkeit, Farbe) als robuste Standardabweichung der Pixel-Unterschiede (vor Abzug der Toleranz)
    noiseOf(C) {
      const { w, h, mask } = this;
      const ys = [], cs = [];
      const step = Math.max(3, Math.round(Math.sqrt((w * h) / 4000)));
      for (let y = 4; y < h - 4; y += step) for (let x = 4 + (y % 3); x < w - 4; x += step) {
        const i = y * w + x;
        if (mask[i] !== 1) continue;
        C.at(x, y);
        const r = C.raw(i);
        if (r) { ys.push(r[0]); cs.push(r[1]); }
      }
      if (ys.length < 50) return [0, 0];
      const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
      return [med(ys) / 0.6745, med(cs) / 0.6745 / 1.4];
    }

    diffAt(C, px, py) {
      const { w, h } = this;
      const [TL, TCL] = this.tipNorm(C);
      const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
      if (x0 < 1 || y0 < 1 || x0 >= w - 2 || y0 >= h - 2) return 0;
      let v = 0;
      for (const [dx, dy, k] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
        const x = x0 + dx, y = y0 + dy, i = y * w + x;
        if (!this.mask[i]) continue;
        C.at(x, y);
        const p = C.pixel(i);
        if (p && !p[2]) v += k * Math.max(p[0] / TL, p[1] / TCL);
      }
      return v;
    }

    // Ist die Spitze kurz vor dem Ende (k = -4..-1 Pixel von t aus) in der Helligkeit klar zu sehen? Dann bestimmt die
    // Helligkeit das Ende: Handy-Video speichert Farbe nur in halber Auflösung, die Farbe "läuft" ~1–2 Pixel über das
    // Ende hinaus. Nur wenn die Spitze so hell wie der Untergrund ist, muss die Farbe helfen.
    lumaVisible(o, dir, t, lat, s, C) {
      if (this.lumaMode !== true) return false; // im Prüfstand ohne klaren Vorteil -> vorerst aus
      const nx = -dir[1], ny = dir[0], { w, h } = this;
      // bei grober Auflösung (Spitze nur ~2 Pixel breit) trägt auch die Farbe zur Lage des Endes bei
      if (this.scaleAt(o[0] + dir[0] * t, o[1] + dir[1] * t) < 1.2) return false;
      const [TL] = this.tipNorm(C);
      const vals = [];
      for (let k = -4; k <= -1; k += 0.5) {
        const tt = t + s * k;
        let m = 0;
        for (const q of [-1, -0.5, 0, 0.5, 1]) {
          const x = Math.round(o[0] + dir[0] * tt + nx * (lat + q)), y = Math.round(o[1] + dir[1] * tt + ny * (lat + q));
          if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
          const i = y * w + x;
          if (!this.mask[i]) continue;
          C.at(x, y);
          const p = C.pixel(i);
          if (p && !p[2]) m = Math.max(m, p[0] / TL);
        }
        vals.push(m);
      }
      vals.sort((a, b) => a - b);
      return vals[vals.length >> 1] >= 3;
    }

    // Steckt an dieser Stelle schon ein Pfeil (aus dieser Aufnahme)? Unterschied Referenz <-> leere Scheibe.
    oldDartAt(x, y) {
      const R = this.ref, E = this.emptyRef;
      if (!R || !E || R === E || R.warped || E.warped) return false;
      const { w, h } = this;
      x = Math.round(x); y = Math.round(y);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return false;
      for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
        const i = yy * w + xx;
        if (Math.abs(R.img[i] - E.img[i]) > 16) return true;
        if (R.u && E.u && Math.abs(R.u[i] - E.u[i]) + Math.abs(R.v[i] - E.v[i]) > 12) return true;
      }
      return false;
    }

    // Unterschied an einer Sub-Pixel-Stelle als ein Wert, der linear mit der Abdeckung durch den Pfeil wächst
    // (Helligkeit und Farbe zusammen, jeweils auf ihre Schwelle bezogen)
    coverAt(C, px, py, lumaOnly) {
      const { w, h } = this;
      const [TL, TCL] = this.tipNorm(C);
      const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
      if (x0 < 1 || y0 < 1 || x0 >= w - 2 || y0 >= h - 2) return 0;
      let v = 0;
      for (let k = 0; k < 4; k++) {
        const dx = k & 1, dy = k >> 1, wk = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
        if (!wk) continue;
        const x = x0 + dx, y = y0 + dy, i = y * w + x;
        if (!this.mask[i]) continue;
        C.at(x, y);
        const p = C.pixel(i);
        if (p && !p[2] && !(C.shadowAt && C.shadowAt(x, y))) v += wk * (lumaOnly ? p[0] / TL : Math.hypot(p[0] / TL, p[1] / TCL));
      }
      return v;
    }

    // Spitzen-Ende per Modell: Die Spitze wird zum Ende hin dünner (Kontrast fällt linear ab) und endet evtl. stumpf;
    // das Bild ist leicht unscharf. Modell c(t) = a·Stufe + g·Rampe (beides mit der Unschärfe gefaltet) wird an das
    // Profil entlang der Achse angepasst – das Ende liegt dort, wo die (gedachte) scharfe Spitze aufhört.
    // Liefert die neue Lage (t) oder null.
    fitTipEnd(o, dir, tipT, lat, s, C) {
      const nx = -dir[1], ny = dir[0];
      const { w, h } = this, R = this.ref;
      const K0 = -12, K1 = 4, ST = 0.5;
      const ks = [], vs = [];
      const bg = (k) => {
        const t = tipT + s * k, x = Math.round(o[0] + dir[0] * t + nx * lat), y = Math.round(o[1] + dir[1] * t + ny * lat);
        if (x < 0 || y < 0 || x >= w || y >= h) return null;
        const i = y * w + x;
        return [R.img[i], R.u ? R.u[i] : 128, R.v ? R.v[i] : 128];
      };
      const b0 = bg(1.5);
      if (!b0) return null;
      // nur der zusammenhängende Teil vor dem Ende mit gleichem Hintergrund (sonst ändert sich der Kontrast)
      let kStart = K0;
      for (let k = 1; k >= K0; k -= ST) {
        const b = bg(k);
        if (!b || Math.abs(b[0] - b0[0]) > 22 || Math.abs(b[1] - b0[1]) + Math.abs(b[2] - b0[2]) > 10) { kStart = k + ST; break; }
      }
      if (kStart > -2.5) return null;
      const lumaOnly = this.lumaVisible(o, dir, tipT, lat, s, C);
      for (let k = kStart; k <= K1; k += ST) {
        const t = tipT + s * k, px = o[0] + dir[0] * t + nx * lat, py = o[1] + dir[1] * t + ny * lat;
        let m = 0;
        for (const q of [-1, -0.5, 0, 0.5, 1]) m = Math.max(m, this.coverAt(C, px + nx * q, py + ny * q, lumaOnly));
        ks.push(k); vs.push(m);
      }
      let vmax = 0;
      for (const v of vs) vmax = Math.max(vmax, v);
      if (vmax < 2) return null;
      const Phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2)), phi = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
      let best = null;
      for (const sg of [0.8, 1.1, 1.5]) for (let te = kStart + 1.5; te <= 3; te += 0.1) {
        // kleinste Quadrate für a, g >= 0 (2x2), Grundrauschen b fest ~ Median der Werte hinter dem Ende
        let sSS = 0, sSR = 0, sRR = 0, sSv = 0, sRv = 0;
        const S = [], Rm = [];
        for (let j = 0; j < ks.length; j++) {
          const z = (te - ks[j]) / sg;
          const sv = Phi(z), rv = sg * (z * Phi(z) + phi(z));
          S.push(sv); Rm.push(rv);
          sSS += sv * sv; sSR += sv * rv; sRR += rv * rv; sSv += sv * vs[j]; sRv += rv * vs[j];
        }
        const det = sSS * sRR - sSR * sSR;
        let a = 0, g = 0;
        if (det > 1e-9) { a = (sRR * sSv - sSR * sRv) / det; g = (sSS * sRv - sSR * sSv) / det; }
        if (a < 0) { a = 0; g = sRR > 0 ? Math.max(0, sRv / sRR) : 0; }
        if (g < 0) { g = 0; a = sSS > 0 ? Math.max(0, sSv / sSS) : 0; }
        let err = 0;
        for (let j = 0; j < ks.length; j++) { const e = vs[j] - a * S[j] - g * Rm[j]; err += e * e; }
        if (!best || err < best.err) best = { err, te, a, g, sg };
      }
      if (this.traceTip) this.lastFit = { best, ks, vs: vs.map((v) => +v.toFixed(2)), kStart };
      return best ? tipT + s * best.te : null;
    }

    // Spitzen-Ende auf Bruchteile eines Pixels: Halbwert-Durchgang des Unterschieds entlang der Achse
    refineTip(o, dir, tipT, lat, s, C) {
      if (this.tipFit !== false) { const f = this.fitTipEnd(o, dir, tipT, lat, s, C); if (f != null) return f; }
      const nx = -dir[1], ny = dir[0];
      const at = (k) => {
        const t = tipT + s * k;
        const px = o[0] + dir[0] * t + nx * lat, py = o[1] + dir[1] * t + ny * lat;
        // quer zur Achse das Maximum (die Spitze ist dünn, die Achse evtl. minimal versetzt)
        let m = 0;
        for (const q of [-0.75, -0.25, 0.25, 0.75]) m = Math.max(m, this.diffAt(C, px + nx * q, py + ny * q));
        return m;
      };
      // Bezugswert (Kontrast der Spitze) nur dort, wo der Hintergrund wie am Spitzen-Ende aussieht: Läuft die Spitze
      // z. B. vom roten Triple-Ring auf das helle Feld, ist sie dort viel schwächer zu sehen – sonst endet sie zu früh.
      const { w } = this, R = this.ref;
      const bg = (k) => {
        const t = tipT + s * k, x = Math.round(o[0] + dir[0] * t + nx * lat), y = Math.round(o[1] + dir[1] * t + ny * lat), i = y * w + x;
        if (x < 0 || y < 0 || x >= w || y >= this.h) return null;
        return [R.img[i], R.u ? R.u[i] : 128, R.v ? R.v[i] : 128];
      };
      const b0 = bg(0.5);
      const body = [];
      for (let k = -5; k <= -1; k += 0.5) {
        const b = bg(k);
        if (b0 && b && (Math.abs(b[0] - b0[0]) > 22 || Math.abs(b[1] - b0[1]) + Math.abs(b[2] - b0[2]) > 10)) continue;
        body.push(at(k));
      }
      if (body.length < 3) return tipT;
      body.sort((a, b) => a - b);
      const ref = body[body.length >> 1];
      if (!(ref >= 1.2)) return tipT;
      const half = 0.5 * ref;
      let prevK = -1.5, prevV = at(-1.5), cross = null;
      for (let k = -1.25; k <= 3; k += 0.25) {
        const v = at(k);
        if (prevV >= half && v < half) { cross = prevK + ((prevV - half) / (prevV - v)) * 0.25; }
        if (v >= half) cross = null; // weiter innerhalb der Spitze
        prevK = k; prevV = v;
      }
      if (cross === null) return tipT;
      return tipT + s * cross;
    }

    // Sucht ab der Front weiter Richtung Spitze und folgt dabei einer dünnen Linie (die Spitze kann leicht
    // schräg zur geschätzten Achse liegen). Liefert [Strecke entlang der Achse, seitlicher Versatz] in Pixeln.
    extendTip(o, dir, front, s, C, maxExt) {
      const { w, h } = this;
      const [TL, TCL] = this.tipNorm(C);
      const nx = -dir[1], ny = dir[0];
      let lumaOnly = this.lumaVisible(o, dir, front, 0, s, C);
      const score = (px, py) => {
        const x = Math.round(px), y = Math.round(py);
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return 0;
        const i = y * w + x;
        if (!this.mask[i]) return 0;
        C.at(x, y);
        const p = C.pixel(i);
        if (!p || p[2]) return 0;
        const v = lumaOnly ? p[0] / TL : Math.max(p[0] / TL, p[1] / TCL);
        return v > 0 && C.shadowAt && C.shadowAt(x, y) ? 0 : v;
      };
      let last = 0, lastLat = 0, lat = 0, lastOld = -1, oldLen = 0;
      this.tipHitOld = false;
      for (let k = 0.5; k <= maxExt + oldLen; k += 0.5) {
        const t = front + s * k;
        const cx = o[0] + dir[0] * t, cy = o[1] + dir[1] * t;
        const maxLat = 1.5 + 0.2 * k; // höchstens ~11° Abweichung von der Achse
        let best = 0, bq = lat;
        for (let q = lat - 1.5; q <= lat + 1.5; q += 0.5) {
          if (Math.abs(q) > maxLat) continue;
          const sc = score(cx + nx * q, cy + ny * q) - Math.abs(q - lat) * 0.05; // leichte Vorliebe für gerade weiter
          if (sc > best) { best = sc; bq = q; }
        }
        if (this.traceTip) this.traceTip.push([k, +best.toFixed(2), +bq.toFixed(1)]);
        if (best >= 1) { last = k; lastLat = bq; lat = 0.6 * lat + 0.4 * bq; }
        else if (this.oldDartAt(cx + nx * lat, cy + ny * lat)) {
          // ein älterer Pfeil liegt im Weg (gleiche Farbe -> kaum Unterschied): hindurch weitersuchen
          lastOld = k; if (oldLen < 40) oldLen += 0.5;
          if (k - last <= 3) this.tipHitOld = true;
        } else if (k - Math.max(last, lastOld) > 2.5) break; // Lücke -> Ende der Spitze
      }
      if (last < lastOld) this.tipHitOld = true; // endet an/in einem alten Pfeil
      return [last, lastLat];
    }

    evaluate() {
      const minPx = this.minPx();
      const maxPx = this.boardPx * 0.15;
      let d = this.diff(this.cur, this.ref, true);

      // Kleine Erschütterung (gemessen, < 2,5 Pixel): Kalibrierung exakt mitschieben, Bildvergleich gleicht sie ohnehin aus
      let sh = 0;
      for (const [cx, cy] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h], [this.w / 2, this.h / 2]]) sh = Math.max(sh, Math.hypot(...this.motionAt(d.C.P, cx, cy)));
      if (this.autoTrack && sh > 0.2 && sh < 2.5 && !this.lost) this.shiftCalibration(d.C.P);
      // Großer Unterschied oder typisches Verrutsch-Muster? Lage über die Farbringe neu bestimmen
      if (this.autoTrack && (d.count > maxPx || sh >= 2.5 || (d.count > 4 * minPx && this.slipLikely(d)))) {
        const r = this.realign(40);
        if (r && r.moved) {
          d = this.diff(this.cur, this.ref, true);
          this.status('Kamera verrutscht – nachgeführt');
        }
        // große Änderung ohne neue Lage (jemand davor, Licht, Handy stark bewegt): gleich die Lage prüfen
        else if (d.count > maxPx) this.placementCheck();
      }
      if (this.lost) return; // Handy bewegt: mit dem alten Raster würde falsch gezählt

      if (this.phase === 'pull') {
        const c = this.clearedCheck();
        this.lastClear = c.how || (c.e ? `noch ${c.e.count} px` : '');
        if (c.cleared) {
          this.markCleared();
          this.status('Scheibe frei');
          this.cb.onCleared && this.cb.onCleared();
        } else {
          this.status('Pfeile ziehen …');
        }
        return;
      }
      if (this.phase !== 'throw') {
        // Pause (z. B. Gegner ist dran): Referenz laufend übernehmen. Ist die Scheibe leer, auch das Leer-Bild –
        // sonst veraltet es bei Lichtänderungen und das Ziehen wird später nicht mehr erkannt.
        const same = this.emptyRef === this.ref;
        this.ref = this.snapRef();
        if (same || !this.emptyRef) this.emptyRef = this.ref;
        this.status('Pausiert');
        return;
      }

      if (this.awaitClear && this.emptyRef) {
        // Pfeile der vorigen Aufnahme stecken noch. Wurde in dieser Aufnahme schon geworfen, nur streng prüfen.
        const fresh = !this.turnDarts;
        const c = this.clearedCheck(this.oldPts, fresh);
        const e = c.e || this.diff(this.cur, this.emptyRef, true);
        if (c.cleared) {
          // alte Pfeile gezogen -> ab jetzt normale Aufnahme
          this.awaitClear = false; this.oldPts = null;
          if (fresh) this.markCleared();
          else { this.ref = this.snapRef(); this.exclude = null; }
          this.status('Scheibe frei – wirf!');
          return;
        }
        // Stellen, die wieder wie die leere Scheibe aussehen (gezogene Pfeile), sind keine neuen Würfe
        let cnt = 0;
        for (let i = 0; i < d.bin.length; i++) { if (d.bin[i] && !e.bin[i]) d.bin[i] = 0; cnt += d.bin[i]; }
        d.count = cnt;
        if (d.count < minPx) { this.ref = this.snapRef(); this.status('Pfeile ziehen …'); return; }
      }
      if (d.count < minPx) {
        // kleine Licht-Schwankungen übernehmen (bei leerer Scheibe auch ins Leer-Bild)
        const same = this.emptyRef === this.ref;
        this.ref = this.snapRef();
        if (same && !this.turnDarts && !this.awaitClear) this.emptyRef = this.ref;
        this.status('Bereit – wirf!');
        return;
      }
      // Pfeile (auch nur 1 oder 2) wieder gezogen? -> Aufnahme zu Ende
      if (this.emptyRef && this.emptyRef !== this.ref && !this.awaitClear) {
        const c = this.clearedCheck();
        if (c.cleared && (this.turnDarts || c.how !== 'pfeile')) {
          this.markCleared();
          this.status('Scheibe frei');
          this.cb.onCleared && this.cb.onCleared();
          return;
        }
        // Stellen, die wieder wie die leere Scheibe aussehen, sind gezogene Pfeile – kein neuer Wurf
        if (c.e) {
          let cnt = 0;
          for (let i = 0; i < d.bin.length; i++) { if (d.bin[i] && !c.e.bin[i]) d.bin[i] = 0; cnt += d.bin[i]; }
          d.count = cnt;
          if (d.count < minPx) { this.ref = this.snapRef(); this.status('Pfeil gezogen …'); return; }
        }
      }
      if (d.count > maxPx) {
        this.ref = this.snapRef();
        this.status('Große Änderung – Referenz neu gesetzt');
        this.cb.onLargeChange && this.cb.onLargeChange();
        return;
      }

      this.lastAnalyze = '';
      const groups = this.groupDarts(d);
      const found = [], rejected = [];
      for (const g of groups) {
        if (g.length < minPx) break;
        const r = this.analyze(g, d);
        if (r.reject) { rejected.push(r.reject); continue; }
        // Spitze außerhalb der Scheibe? Dann ist das (ohne Auto-Miss) kein Treffer – evtl. ist ein anderer Fleck der Pfeil
        const [obx, oby] = applyH(this.H, (r.tip[0] + 0.5) / this.w, (r.tip[1] + 0.5) / this.h);
        if (Math.hypot(obx, oby) > OUTSIDE_R && !this.autoMiss) { rejected.push('außerhalb der Scheibe'); continue; }
        // Plausibilität der Größe: ein Pfeil ist (auch teilweise verdeckt) ein deutliches Stück lang;
        // knapp außerhalb des Doppelrings (Miss) verlangen wir einen eindeutig ganzen Pfeil
        const rr = Math.hypot(obx, oby);
        if (r.L < 0.22 * r.expLen) { rejected.push('zu klein'); continue; }
        if (rr > 170 && (r.L < 0.4 * r.expLen || g.length < 2 * minPx)) { rejected.push('außerhalb der Scheibe'); continue; }
        // weitere Pfeile im selben Bild nur, wenn sie eindeutig eigenständig sind (zwei schnelle Würfe)
        if (found.length) {
          if (g.length < 2.5 * minPx || r.L < 0.45 * r.expLen) continue;
          const far = found.every((f) => Math.hypot(f.tip[0] - r.tip[0], f.tip[1] - r.tip[1]) > 30 * r.sc);
          if (!far) continue;
        }
        found.push(r);
        if (found.length >= 3) break;
      }
      this.lastDebug = { bin: d.bin, w: this.w, h: this.h, rejected };
      if (!found.length) {
        this.ref = this.snapRef();
        this.status(rejected.length ? `Ignoriert (${rejected[0]})` : 'Bereit – wirf!');
        return;
      }
      const emitted = [];
      let emittedAny = false;
      for (const r of found) {
        const u = (r.tip[0] + 0.5) / this.w, v = (r.tip[1] + 0.5) / this.h;
        const [bx, by] = applyH(this.H, u, v);
        const rad = Math.hypot(bx, by);
        if (rad > 170 && (rad > OUTSIDE_R || emittedAny)) {
          // außerhalb: nur als "Miss" zählen, wenn gewünscht und der Fleck eindeutig ein ganzer Pfeil ist
          if (!this.autoMiss || r.L < 0.45 * r.expLen) { rejected.push('außerhalb der Scheibe'); continue; }
        }
        // Richtung zur Spitze auf der Scheibe (mm) – für die gelernte Korrektur aus Nutzer-Korrekturen
        const [qx, qy] = applyH(this.H, (r.tip[0] + r.tipDir[0] * 4 + 0.5) / this.w, (r.tip[1] + r.tipDir[1] * 4 + 0.5) / this.h);
        const bl = Math.hypot(qx - bx, qy - by) || 1;
        const bdir = [(qx - bx) / bl, (qy - by) / bl];
        // Sichtbar ist das Ende des Spitzen-Zylinders (Ø ~2 mm) – es reicht im Bild um etwa den Spitzen-Radius über die
        // Einstichstelle (Mitte) hinaus. Gewertet wird die Mitte: um ~1 mm zurücksetzen (+ gelernte Korrektur).
        const back = (this.tipBias || 0) - (this.pointBack ?? 1.0);
        let fx = bx + bdir[0] * back, fy = by + bdir[1] * back;
        // gelernte Fein-Drehung (aus Korrekturen genau an Segmentgrenzen, höchstens ±3°)
        if (this.rotFix) { const c = Math.cos(this.rotFix * Math.PI / 180), s = Math.sin(this.rotFix * Math.PI / 180); [fx, fy] = [fx * c - fy * s, fx * s + fy * c]; }
        const dart = Board.score(fx, fy);
        dart.x = fx; dart.y = fy; dart.auto = true; dart.bdir = [Math.round(bdir[0] * 1000) / 1000, Math.round(bdir[1] * 1000) / 1000];
        if (r.unsure) dart.unsure = true; // Spitze verdeckt – geschätzt
        dart.cid = this.capture(r.tip, Board.label(dart), fx, fy);
        emitted.push({ dart, u, v, pix: r.pix });
        emittedAny = true;
        if (r.shapeConf && r.by !== 'einstellung' && !r.unsure) this.learnFlight(r.tip, r.shapeFlight, r.Ltip || r.L); // Richtung laut Form
      }
      this.ref = this.snapRef();
      this.exclude = null;
      if (!emitted.length) { this.status(`Ignoriert (${rejected[0]})`); return; }
      for (const e of emitted) {
        (this.turnBlobs || (this.turnBlobs = [])).push(e.pix);
        this.rememberDart(e.pix);
        this.turnDarts = (this.turnDarts || 0) + 1;
        this.lastDebug.tip = [e.u, e.v];
        (this.lastDebug.tips || (this.lastDebug.tips = [])).push([e.u, e.v, Board.label(e.dart)]);
        this.status('Treffer: ' + Board.label(e.dart));
        this.cb.onDart && this.cb.onDart(e.dart, { u: e.u, v: e.v });
      }
    }

    // Prüf-Kamera (2. Handy): gezielt an einer Stelle nachsehen, die das Haupt-Handy gemeldet hat.
    // Vergleicht das aktuelle (ruhige) Bild mit dem Bild vor dem Wurf in voller Auflösung, sucht den Pfeil, dessen
    // Spitze in der Nähe liegt, und misst sie genau. Ändert nichts am Zustand (kein Zählen, keine neue Referenz).
    // Rückgabe: { x, y, bdir, unsure } in mm auf der Scheibe oder null (nichts Sicheres gesehen).
    checkAt(bx, by, radius = 25) {
      if (!this.H || !this.ref || !this.w || this.lost) return null;
      if (this.stable < 2) return null; // Bild noch in Bewegung (Arm, Pfeil schwingt nach)
      if (this.avgN >= 2 && this.stable >= 3) this.useAverage();
      else { this.grab(); this.ensureGray(); }
      const d = this.diff(this.cur, this.ref, true);
      const minPx = this.minPx();
      if (d.count < minPx) return null;
      let best = null, bestD = radius;
      for (const g of this.groupDarts(d)) {
        if (g.length < minPx) break;
        const r = this.analyze(g, d);
        if (r.reject || r.L < 0.22 * r.expLen) continue;
        const [tx, ty] = applyH(this.H, (r.tip[0] + 0.5) / this.w, (r.tip[1] + 0.5) / this.h);
        const [qx, qy] = applyH(this.H, (r.tip[0] + r.tipDir[0] * 4 + 0.5) / this.w, (r.tip[1] + r.tipDir[1] * 4 + 0.5) / this.h);
        const bl = Math.hypot(qx - tx, qy - ty) || 1;
        const bdir = [(qx - tx) / bl, (qy - ty) / bl];
        const back = (this.tipBias || 0) - (this.pointBack ?? 1.0);
        const fx = tx + bdir[0] * back, fy = ty + bdir[1] * back;
        const dist = Math.hypot(fx - bx, fy - by);
        if (dist < bestD) { bestD = dist; best = { x: fx, y: fy, bdir: [Math.round(bdir[0] * 1000) / 1000, Math.round(bdir[1] * 1000) / 1000], unsure: !!r.unsure, dist }; }
      }
      return best;
    }

    // Bildausschnitt um einen erkannten Pfeil merken (vorher/nachher) – für das Erkennungsprotokoll
    capture(tip, label, x, y) {
      const id = (this.capN = (this.capN || 0) + 1);
      try {
        const { w, h } = this, R = 64;
        const cx = Math.round(tip[0]), cy = Math.round(tip[1]);
        const before = new Uint8ClampedArray(4 * R * R * 4), after = new Uint8ClampedArray(4 * R * R * 4);
        for (let yy = 0; yy < 2 * R; yy++) for (let xx = 0; xx < 2 * R; xx++) {
          const sx = cx - R + xx, sy = cy - R + yy, o = (yy * 2 * R + xx) * 4;
          if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
          const i = sy * w + sx, g = this.ref.img[i];
          before[o] = before[o + 1] = before[o + 2] = g; before[o + 3] = 255;
          after[o] = this.rgba[i * 4]; after[o + 1] = this.rgba[i * 4 + 1]; after[o + 2] = this.rgba[i * 4 + 2]; after[o + 3] = 255;
        }
        const cap = { id, label, x, y, tip: [cx, cy], size: 2 * R, before, after, t: Date.now(), by: this.lastBy || null, frame: { w, h } };
        (this.captures || (this.captures = [])).push(cap);
        if (this.captures.length > 8) this.captures.shift();
        // ganzes Kamerabild dieses Wurfs (für das Erkennungsprotokoll, falls der Pfeil korrigiert wird)
        if (typeof document !== 'undefined' && this.rgba && this.rgba.length === w * h * 4) {
          const c = this.shotCanvas || (this.shotCanvas = document.createElement('canvas'));
          if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
          c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(this.rgba), w, h), 0, 0);
          if (c.toBlob) c.toBlob((b) => { cap.shot = b; }, 'image/jpeg', 0.85);
        }
      } catch (_) {}
      return id;
    }

    // Aus einer Nutzer-Korrektur lernen: Liegt die erkannte Spitze immer wieder ein Stück zu weit hinten (oder vorne)
    // entlang des Pfeils, wird die Spitze künftig um diesen Betrag verschoben. Seitliche Fehler werden nicht gelernt.
    learnFromCorrection(detected, corrected) {
      if (!detected || !detected.auto || !detected.bdir || !Number.isFinite(detected.x)) return null;
      const target = Board.nearestInField(corrected, detected.x, detected.y);
      if (!target) return null;
      const vx = target[0] - detected.x, vy = target[1] - detected.y;
      // Nachbarsegment knapp an der Grenze (gleicher Abstand zur Mitte): Raster minimal verdreht?
      const r0 = Math.hypot(detected.x, detected.y), r1 = Math.hypot(target[0], target[1]);
      if (r0 > 20 && Math.abs(r1 - r0) < 2.5 && corrected.seg !== 25 && Math.hypot(vx, vy) < 6) {
        let da = (Math.atan2(target[1], target[0]) - Math.atan2(detected.y, detected.x)) * 180 / Math.PI;
        if (da > 180) da -= 360; if (da < -180) da += 360;
        if (Math.abs(da) < 4) {
          const R = (this.rotSamples || (this.rotSamples = []));
          R.push(da + Math.sign(da) * 0.4); // knapp über die Grenze hinaus
          if (R.length > 8) R.shift();
          if (R.length >= 3) {
            const sorted = R.slice().sort((a, b) => a - b), med = sorted[sorted.length >> 1];
            const same = R.filter((v) => Math.sign(v) === Math.sign(med)).length / R.length;
            if (same >= 0.8) {
              this.rotFix = Math.max(-3, Math.min(3, (this.rotFix || 0) + med));
              this.rotSamples = [];
              this.cb.onBias && this.cb.onBias(this.tipBias || 0);
            }
          }
        }
      }
      const along = vx * detected.bdir[0] + vy * detected.bdir[1];
      const lat = Math.hypot(vx - along * detected.bdir[0], vy - along * detected.bdir[1]);
      if (lat > 3 || Math.abs(along) > 15) return null; // nicht mit einem Längenfehler erklärbar
      const S = (this.biasSamples || (this.biasSamples = []));
      S.push(along);
      if (S.length > 12) S.shift();
      // erst nach 6 gleichartigen Korrekturen nachstellen, höchstens ±4 mm (eine falsche Korrektur von Hand
      // darf die Erkennung nie dauerhaft verstellen)
      if (S.length >= 6) {
        const sorted = S.slice().sort((a, b) => a - b), med = sorted[sorted.length >> 1];
        const same = S.filter((v) => Math.sign(v) === Math.sign(med)).length / S.length;
        if (Math.abs(med) > 0.8 && same >= 0.8) {
          this.tipBias = Math.max(-4, Math.min(4, (this.tipBias || 0) + 0.6 * med));
          this.biasSamples = [];
          this.cb.onBias && this.cb.onBias(this.tipBias);
        }
      }
      return along;
    }

    // Live-Differenzbild für die Debug-Ansicht
    debugMask() {
      if (!this.ref || !this.cur || !this.mask) return null;
      this.ensureGray();
      return { bin: this.diff(this.cur, this.ref, true).bin, w: this.w, h: this.h };
    }
  }

  return { DartDetector, makeRef, solveH, applyH, invertH, findTip, fitAxis, largestComponent, components, dilate, CAL_DST, MIN_QUALITY };
});
