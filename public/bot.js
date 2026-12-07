// Bot-Gegner: zielt wie ein echter Spieler (Scoring auf T20, Finish nach Checkout-Weg) und streut je nach Stärke.
// Läuft im Browser und in den Tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./board.js'), require('./game.js'));
  else root.Bot = factory(root.Board, root.DartGame);
})(typeof self !== 'undefined' ? self : this, function (Board, Game) {
  // sigma = Streuung in mm (Standardabweichung je Richtung); avg = ungefährer 3-Dart-Average (501)
  // sigma = Streuung in mm, dbl = zusätzliche Unsicherheit auf Doppel/Bull, miss = Anteil völlig verzogener Pfeile
  // (daneben/abgeprallt), single = zielt aufs große Feld statt aufs Triple; avg = ungefährer 3-Dart-Average (501, ganzes Leg)
  const LEVELS = [
    { id: 1, name: 'Anfänger', sigma: 36, dbl: 1.25, miss: 0.07, single: true, avg: 18 },
    { id: 2, name: 'Hobby', sigma: 27, dbl: 1.25, miss: 0.04, single: true, avg: 26 },
    { id: 3, name: 'Vereinsspieler', sigma: 19, dbl: 1.2, miss: 0.02, single: false, avg: 40 },
    { id: 4, name: 'Profi', sigma: 12.5, dbl: 1.12, miss: 0.005, single: false, avg: 60 },
    { id: 5, name: 'Weltklasse', sigma: 7.5, dbl: 1.06, miss: 0, single: false, avg: 88 },
  ];
  const level = (id) => LEVELS.find((l) => l.id === Number(id)) || LEVELS[2];

  // Ziel aus einer Beschriftung wie 'T20', 'D16', 'Bull', '25', '5'
  function parse(lbl) {
    if (lbl === 'Bull') return { seg: 25, mult: 2 };
    if (lbl === '25') return { seg: 25, mult: 1 };
    const m = /^([TD]?)(\d+)$/.exec(lbl);
    if (!m) return { seg: 20, mult: 3 };
    return { seg: Number(m[2]), mult: m[1] === 'T' ? 3 : m[1] === 'D' ? 2 : 1 };
  }
  const GOOD_LEAVE = [32, 40, 16, 24, 36, 20, 8, 12, 28, 4, 2];

  // Worauf zielt der Bot? rem = Rest, dartsLeft = Pfeile in der Aufnahme
  function target(rem, dartsLeft, doubleOut) {
    const co = Game.checkout(rem, dartsLeft, doubleOut);
    if (co && co.length) return parse(co[0]);
    if (doubleOut && rem <= 60) {
      // auf ein gutes Doppel stellen
      for (const leave of GOOD_LEAVE) { const n = rem - leave; if (n >= 1 && n <= 20) return { seg: n, mult: 1 }; }
      if (rem > 40) return { seg: rem - 40 <= 20 ? rem - 40 : 20, mult: 1 };
    }
    if (rem === 1 && doubleOut) return { seg: 20, mult: 3 }; // nicht möglich – Hauptsache werfen
    return { seg: 20, mult: 3 };
  }
  function aimPoint(t) {
    if (t.seg === 25) return [0, 0];
    if (t.mult === 1) { const i = Board.ORDER.indexOf(t.seg); return Board.polar(t.seg ? 135 : 0, i * 18); }
    return Board.position(t);
  }
  // Normalverteilter Zufall
  function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  // Einen Pfeil werfen. Gibt { seg, mult, value, x, y } zurück.
  function throwDart(rem, dartsLeft, doubleOut, lvl, rnd = Math.random) {
    const L = level(lvl);
    let t = target(rem, dartsLeft, doubleOut);
    // schwächere Spieler zielen beim Punkten aufs große Feld, nicht aufs Triple
    if (L.single && t.mult === 3) t = { seg: t.seg, mult: 1 };
    // völlig verzogen (neben die Scheibe / abgeprallt)
    if (L.miss && rnd() < L.miss) return { seg: 0, mult: 0, value: 0, x: null, y: null, bot: true };
    const [ax, ay] = aimPoint(t);
    // aufs Doppel/Bull unsicherer (Druck) – je schwächer, desto mehr
    const s = L.sigma * (t.mult === 2 || t.seg === 25 ? L.dbl : 1);
    const x = ax + gauss(rnd) * s, y = ay + gauss(rnd) * s;
    const d = Board.score(x, y);
    return { seg: d.seg, mult: d.mult, value: d.value, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, bot: true };
  }

  return { LEVELS, level, target, throwDart, parse };
});
