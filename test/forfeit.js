const S = require('../public/stats.js');
const assert = require('assert');
// alte, falsche Daten: Aufgabe-Sieg mit 401 Rest -> bestCheckout 401, Spielprotokoll co 170 + 180er
const s = S.empty();
s.bestCheckout = 401;
s.history = [{ t: 1, won: true, co: 170, turns: [60, 40, 180], n180: 1 }, { t: 2, won: true, co: 56, turns: [100, 56] }, { t: 3, won: false, turns: [45] }];
assert.strictEqual(S.repair(s), true);
assert.strictEqual(s.bestCheckout, 56, 'echtes Finish 56');
assert.deepStrictEqual(s.history[0].turns, [60, 40]); assert.strictEqual(s.history[0].n180, 0); assert.ok(s.history[0].ff);
assert.strictEqual(S.repair(s), false, 'zweites Mal nichts zu tun');
// Zusammenführen mit alter Cloud-Statistik repariert ebenfalls
const m = S.merge(Object.assign(S.empty(), { bestCheckout: 301, history: [] }), s);
assert.strictEqual(m.bestCheckout, 56);
// Leaderboard-Eintrag
assert.ok(S.leaderboardEntry(m, 'Luca').bestCheckout <= 170);
console.log('Aufgabe-Finish-Tests ok');
