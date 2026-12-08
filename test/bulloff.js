// Online: Gegner gefunden → 15 s vorbereiten → ausbullen (wer näher am Bull ist, fängt an)
const assert = require('assert');
const { createRooms } = require('../rooms.js');
let clock = 5e6;
let timers = [];
const later = (fn, ms) => { const t = { fn, at: clock + ms }; timers.push(t); return t; };
const advance = (ms) => { clock += ms; const due = timers.filter((t) => t.at <= clock); timers = timers.filter((t) => t.at > clock); due.forEach((t) => t.fn()); };
let n = 0;
const sock = (name) => ({ readyState: 1, meta: {}, msgs: [], user: { uid: 'b' + ++n, name }, send(s) { this.msgs.push(JSON.parse(s)); }, close() {}, last(t) { return [...this.msgs].reverse().find((m) => m.t === t); } });
const R = createRooms({ bullOff: true, now: () => clock, later });
const A = sock('Anna'), B = sock('Ben');
R.handle(A, { t: 'quick', startScore: 501 }); R.handle(B, { t: 'quick', startScore: 501 });
let room = A.last('room').room;
const ida = A.last('joined').id, idb = B.last('joined').id;
assert(room.pre && room.pre.phase === 'found' && room.game, 'erst „Gegner gefunden“');
R.handle(A, { t: 'dart', dart: { seg: 20, mult: 3 } });
assert(/beginnt gleich/.test(A.last('error').msg), 'vor dem Spiel kein Wurf');
advance(3600);
assert(A.last('room').room.pre.phase === 'prep' && Math.abs(A.last('room').room.pre.left - 15000) < 50, '15 s vorbereiten');
R.handle(A, { t: 'bull', x: 0, y: 0 });
assert(/nicht ausgebullt/.test(A.last('error').msg), 'Ausbullen erst nach der Vorbereitung');
advance(15000);
assert(A.last('room').room.pre.phase === 'bull', 'dann ausbullen');
R.handle(A, { t: 'bull', x: 30, y: 4 });
let v = B.last('room').room.pre;
assert(v.throws[ida].done && v.throws[ida].d === undefined && !v.throws[idb], 'Gegner sieht nur „geworfen“, nicht wo');
R.handle(A, { t: 'bull', x: 0, y: 0 });
assert(B.last('room').room.pre.throws[ida].d === undefined, 'nur ein Wurf zählt');
R.handle(B, { t: 'bull', x: 8, y: -5 });
v = A.last('room').room.pre;
assert(v.phase === 'result' && v.starter === idb && v.throws[ida].d > 30 && v.throws[idb].d < 10, 'Ben ist näher am Bull');
room = A.last('room').room;
assert(room.game.players[room.game.current].id === idb && room.game.starter === room.game.players.findIndex((p) => p.id === idb), 'Ben fängt an');
advance(4600);
room = A.last('room').room;
assert(!room.pre, 'danach geht das Spiel los');
R.handle(A, { t: 'dart', dart: { seg: 20, mult: 1 } });
assert(/nicht dran/.test(A.last('error').msg), 'Anna ist nicht dran');
R.handle(B, { t: 'dart', dart: { seg: 20, mult: 3 } });
assert(B.last('room').room.game.turn.darts.length === 1, 'Ben wirft');

// Gleichstand (beide im Bullseye) → nochmal
const C = sock('C'), D = sock('D');
R.handle(C, { t: 'quick', startScore: 301 }); R.handle(D, { t: 'quick', startScore: 301 });
const idc = C.last('joined').id;
advance(3600); advance(15000);
R.handle(C, { t: 'bull', x: 1, y: 1 }); R.handle(D, { t: 'bull', x: -2, y: 3 });
v = C.last('room').room.pre;
assert(v.phase === 'bull' && v.tie && v.round === 2 && v.last.length === 2, 'beide Bullseye → nochmal');
// D wirft nicht mehr → nach Ablauf fängt C an
R.handle(C, { t: 'bull', x: 50, y: 0 });
advance(60e3);
v = C.last('room').room.pre;
assert(v.phase === 'result' && v.starter === idc, 'wer nicht wirft, verliert das Ausbullen');
// Daneben gegen Treffer
const E = sock('E'), F = sock('F');
R.handle(E, { t: 'quick', startScore: 501 }); R.handle(F, { t: 'quick', startScore: 501 });
const idf = F.last('joined').id;
advance(3600); advance(15000);
R.handle(E, { t: 'bull', miss: true }); R.handle(F, { t: 'bull', x: 120, y: 60 });
assert(E.last('room').room.pre.starter === idf, 'Treffer schlägt daneben');

// Freunde: Ausbullen wählbar
const H = sock('Host'), G = sock('Gast');
R.handle(H, { t: 'create' }); const code = H.last('joined').code;
R.handle(G, { t: 'join', code });
R.handle(H, { t: 'start', startScore: 301, bull: false });
assert(!H.last('room').room.pre && H.last('room').room.game, 'Freunde ohne Ausbullen: sofort los');
R.handle(H, { t: 'lobby' });
R.handle(H, { t: 'start', startScore: 301, bull: true });
v = H.last('room').room.pre;
assert(v && v.phase === 'bull', 'Freunde mit Ausbullen: direkt ausbullen (ohne Vorbereitung)');
console.log('Ausbull-Tests ok');
