// Szenen-Generator für den Prüfstand der Scheibensuche (Kalibrierung):
// Dartscheibe in einem echten Raum – Catchring (schwarz/rot/blau), Holzkabinett, farbige Wand mit Postern,
// warmes/kaltes/schwaches Licht, Spot-Abfall, LED-Ringlicht, Glanzflecken, blasse oder kräftige Farben,
// Handy-Blickwinkel (unten, seitlich, weit weg, Hoch-/Querformat), Unschärfe, Farbunterabtastung, Rauschen.
// Liefert RGBA-Bild + wahre Kalibrierpunkte (Pixelmitte = ganze Zahl, wie im BoardFinder).
const S2 = require('./synth2.js');
const F = require('../public/boardfinder.js');

const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Farben (sRGB-Werte bei normalem Licht)
const SURROUNDS = { none: null, black: [22, 22, 24], red: [150, 24, 28], blue: [24, 46, 120], grey: [70, 70, 74] };
const WALLS = [[205, 203, 198], [150, 148, 142], [226, 222, 210], [178, 160, 128], [120, 40, 38], [52, 92, 60], [60, 70, 110], [48, 48, 50], [190, 120, 70]];
const WOOD = [[120, 72, 38], [150, 98, 52], [92, 56, 30], [168, 120, 70]];

function makeScene(seed, o = {}) {
  const rnd = S2.mulberry(seed * 7919 + 13);
  const portrait = o.portrait ?? rnd() < 0.45;
  const big = o.size || (rnd() < 0.5 ? 960 : 1280);
  const w = portrait ? Math.round(big * 9 / 16) : big, h = portrait ? big : Math.round(big * 9 / 16);
  // Handy-Hauptkamera: horizontaler Bildwinkel der langen Seite ~ 62–72°
  const hfov = lerp(60, 72, rnd()) * Math.PI / 180;
  const f = (Math.max(w, h) / 2) / Math.tan(hfov / 2);
  // Kamera: Abstand, seitlich, von unten
  const dist = o.dist ?? lerp(1100, 2600, rnd() ** 0.8);
  const az = (o.az ?? (rnd() - 0.5) * 2 * lerp(10, 55, rnd())) * Math.PI / 180;
  const el = (o.el ?? -lerp(5, 45, rnd())) * Math.PI / 180; // negativ = Handy unter der Scheibe
  const pos = [dist * Math.sin(az) * Math.cos(el), -dist * Math.sin(el), -dist * Math.cos(az) * Math.cos(el)];
  // Scheibe nicht immer genau in der Bildmitte
  const look = [(rnd() - 0.5) * 2 * lerp(0, 160, rnd()) + (o.shift ? o.shift[0] : 0), (rnd() - 0.5) * 2 * lerp(0, 160, rnd()) + (o.shift ? o.shift[1] : 0), 0];
  const roll = (rnd() - 0.5) * 2 * 6 * Math.PI / 180;
  const cam = S2.camera({ w, h, f, pos, look, roll });

  // Umgebung
  const surround = o.surround ?? pick(rnd, ['none', 'black', 'black', 'red', 'red', 'blue', 'grey']);
  const sR = lerp(320, 365, rnd());
  const cabinet = o.cabinet ?? rnd() < 0.4;
  const wood = pick(rnd, WOOD);
  const wall = o.wall || pick(rnd, WALLS);
  const ledRing = o.ledRing ?? rnd() < 0.3;
  const ledR = sR + lerp(5, 30, rnd());
  const posters = [];
  const nPost = o.posters ?? Math.floor(rnd() * 4);
  for (let i = 0; i < nPost; i++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const cx = side * lerp(480, 1100, rnd()), cy = lerp(-500, 500, rnd());
    const pw = lerp(150, 450, rnd()), ph = lerp(150, 500, rnd());
    const c1 = pick(rnd, [[200, 30, 30], [30, 140, 60], [220, 200, 40], [30, 60, 170], [240, 240, 235], [20, 20, 20], [200, 90, 30]]);
    const c2 = pick(rnd, [[200, 30, 30], [30, 140, 60], [240, 240, 235], [20, 20, 20]]);
    posters.push({ cx, cy, pw, ph, c1, c2, stripes: rnd() < 0.5 });
  }
  // Licht
  const light = o.light ?? lerp(0.35, 1.25, rnd() ** 0.9);
  const tint = o.tint || pick(rnd, [[1, 1, 1], [1, 1, 1], [1.12, 0.96, 0.74], [1.2, 0.92, 0.62], [0.92, 0.98, 1.12], [1.05, 1, 0.9]]);
  const spot = { x: (rnd() - 0.5) * 300, y: (rnd() - 0.5) * 300 - 150, r: lerp(350, 1200, rnd()), k: lerp(0, 0.75, rnd()) };
  const glare = rnd() < 0.35 ? { x: (rnd() - 0.5) * 260, y: (rnd() - 0.5) * 260, r: lerp(15, 60, rnd()), a: lerp(0.3, 0.9, rnd()) } : null;
  // Farben der Scheibe: Sättigung (alt/neu, Licht) und Farbton
  const sat = o.sat ?? lerp(0.45, 1.15, rnd());
  const greenHue = rnd() < 0.2 ? 0.35 : 0; // Grün etwas bläulich
  const opts = { wire: lerp(0.35, 0.6, rnd()) };

  const boardCol = (bx, by) => {
    const r = Math.hypot(bx, by);
    if (r <= 226 && !o.noBoard) {
      let c = S2.boardColor(bx, by, opts);
      // Sättigung ändern (um die Helligkeit herum)
      const Y = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
      c = [Y + (c[0] - Y) * sat, Y + (c[1] - Y) * sat, Y + (c[2] - Y) * sat];
      if (greenHue && c[1] > c[0] + 10) c = [c[0], c[1] * (1 - greenHue * 0.3), c[2] + c[1] * greenHue * 0.6];
      return c;
    }
    if (ledRing && Math.abs(r - ledR) < 9) return [255 * 2.2, 255 * 2.2, 255 * 2.1]; // leuchtet (übersteuert)
    if (SURROUNDS[surround] && r <= sR) return SURROUNDS[surround];
    if (cabinet) {
      const ax = Math.abs(bx), ay = Math.abs(by);
      if (ax < 420 && ay < 460) return wood.map((v, i) => v * (0.9 + 0.1 * Math.sin(by * 0.05 + i))); // Rückwand
      if (ax >= 420 && ax < 860 && ay < 460) return wood.map((v) => v * 0.8); // offene Türen
    }
    for (const p of posters) {
      const dx = bx - p.cx, dy = by - p.cy;
      if (Math.abs(dx) < p.pw / 2 && Math.abs(dy) < p.ph / 2) return p.stripes && ((Math.floor(dx / 40) + Math.floor(dy / 400)) & 1) ? p.c2 : p.c1;
    }
    return wall;
  };
  const lit = (bx, by) => {
    const d = Math.hypot(bx - spot.x, by - spot.y) / spot.r;
    let L = light * (1 - spot.k * clamp(d * d, 0, 1));
    if (ledRing && Math.hypot(bx, by) < ledR) L = L * 0.6 + 0.55; // Ringlicht macht die Scheibe hell und gleichmäßig
    return L;
  };

  const img = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    // 2x2 Abtastung gegen Treppchen an den Ringen
    for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) {
      const [bx, by] = F.applyH(cam.Hi2b, x + ox, y + oy);
      let c;
      // hinter der Kamera / sehr weit weg: Wand
      c = boardCol(bx, by);
      let L = lit(bx, by);
      if (glare && Math.hypot(bx - glare.x, by - glare.y) < glare.r) {
        const k = glare.a * (1 - Math.hypot(bx - glare.x, by - glare.y) / glare.r);
        c = [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k];
      }
      r += c[0] * L * tint[0]; g += c[1] * L * tint[1]; b += c[2] * L * tint[2];
    }
    const j = (y * w + x) * 3;
    img[j] = Math.min(255 * 1.4, r / 4); img[j + 1] = Math.min(255 * 1.4, g / 4); img[j + 2] = Math.min(255 * 1.4, b / 4);
  }
  // Pfeile (manchmal stecken schon welche)
  const nDarts = o.darts ?? (rnd() < 0.3 ? 1 + Math.floor(rnd() * 3) : 0);
  for (let i = 0; i < nDarts; i++) {
    const a = rnd() * 2 * Math.PI, rr = lerp(20, 165, rnd());
    S2.drawDart(img, cam, [rr * Math.sin(a), -rr * Math.cos(a)], S2.dartDir(rnd), { shadow: false, flightCol: pick(rnd, [[200, 30, 30], [30, 140, 60], [40, 40, 200], [230, 230, 230]]) });
  }
  // fest vorgegebene Pfeile (für Wurf-Tests): o.dartsAt = [[x, y], …] in mm
  for (const t of o.dartsAt || []) S2.drawDart(img, cam, t, S2.dartDir(S2.mulberry(seed + 5)), { shadow: true, flightCol: [40, 60, 200] });
  const noise = lerp(2, 9, rnd()) / Math.sqrt(Math.max(0.3, light));
  const rgba = S2.toFrame(img, w, h, rnd, { noise, blur: lerp(0.4, 1.4, rnd()) });
  const gt = cam.imgPts.map(([x, y]) => [x - 0.5, y - 0.5]);
  return { rgba, w, h, gt, info: { seed, w, h, dist: Math.round(dist), az: Math.round(az * 180 / Math.PI), el: Math.round(el * 180 / Math.PI), surround, cabinet, ledRing, light: +light.toFixed(2), tint: tint.join('/'), sat: +sat.toFixed(2), glare: !!glare, posters: nPost, darts: nDarts, wall: wall.join(',') } };
}

// Fehler einer gefundenen Kalibrierung gegenüber der Wahrheit (mm auf der Scheibe), Drehung um 36°-Schritte egal
function calibError(pts, gt) {
  if (!pts) return Infinity;
  const Hgt = F.solveH(F.CAL_DST, gt);
  const Hf = F.solveH(F.CAL_DST, pts);
  if (!Hgt || !Hf) return Infinity;
  const Hgt_i2b = F.invertH(Hgt);
  let best = Infinity;
  for (let k = 0; k < 10; k++) {
    let mx = 0;
    for (const r of [20, 60, 103, 140, 166]) for (let a = 0; a < 360; a += 30) {
      const [x, y] = [r * Math.sin((a * Math.PI) / 180), -r * Math.cos((a * Math.PI) / 180)];
      // gefundener Bildpunkt für (x,y) gedreht um k*36 -> zurück in GT-Scheibenkoordinaten
      const ar = ((a + k * 36) * Math.PI) / 180;
      const p = F.applyH(Hf, r * Math.sin(ar), -r * Math.cos(ar));
      const q = F.applyH(Hgt_i2b, p[0], p[1]);
      mx = Math.max(mx, Math.hypot(q[0] - x, q[1] - y));
    }
    best = Math.min(best, mx);
  }
  return best;
}

module.exports = { makeScene, calibError };
