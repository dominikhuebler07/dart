// Scheibensuche in einem eigenen Rechenstrang (Web Worker).
// Die Suche kann auf schwächeren Handys mehrere Sekunden dauern – hier blockiert sie die Seite nicht:
// Knöpfe, Anzeige und Kamera bleiben flüssig, während im Hintergrund gesucht wird.
const v = new URL(self.location.href).searchParams.get('v');
importScripts('board.js' + (v ? '?v=' + v : ''), 'boardfinder.js' + (v ? '?v=' + v : ''));

self.onmessage = (e) => {
  const { id, buf, w, h } = e.data || {};
  const t0 = Date.now();
  let r = null, err = null;
  try { r = self.BoardFinder.findBoard(new Uint8ClampedArray(buf), w, h); }
  catch (x) { err = String((x && x.message) || x); }
  self.postMessage({ id, r: r && { pts: r.pts, quality: r.quality, mode: r.mode || 0 }, ms: Date.now() - t0, err });
};
