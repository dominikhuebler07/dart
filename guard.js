// Schutz des Servers: Sicherheits-Header für den Browser und Bremsen gegen Missbrauch (zu viele Anfragen,
// Verbindungen oder Nachrichten). Bewusst ohne Zusatzpakete.

// Erlaubte Quellen: eigene Seite, Firebase (Anmeldung/Datenbank), Google-Schriften
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.gstatic.com https://apis.google.com https://www.google.com https://*.firebaseapp.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "connect-src 'self' wss: ws: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://www.gstatic.com https://apis.google.com",
  'frame-src https:',
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

function createGuard(opts = {}) {
  const now = opts.now || (() => Date.now());
  const MAX_CONN_PER_IP = opts.maxConn || 120; // Mobilfunk: viele Handys teilen sich eine IP-Adresse
  const hits = new Map(); // key -> [Zeitpunkte]
  const conns = new Map(); // ip -> Anzahl

  function headers(req, res, next) {
    res.set({
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=()',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    });
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
  }

  // höchstens n Mal pro Zeitfenster (z. B. Bug-Meldungen pro Stunde und IP)
  function allow(key, n, windowMs) {
    const t = now();
    const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
    if (list.length >= n) { hits.set(key, list); return false; }
    list.push(t);
    hits.set(key, list);
    if (hits.size > 20000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > 3600e3) hits.delete(k);
    return true;
  }

  function connOpen(ip) {
    const n = conns.get(ip) || 0;
    if (n >= MAX_CONN_PER_IP) return false;
    conns.set(ip, n + 1);
    return true;
  }
  function connClose(ip) {
    const n = (conns.get(ip) || 1) - 1;
    if (n <= 0) conns.delete(ip); else conns.set(ip, n);
  }

  // Nachrichten pro Verbindung: Eimer mit Nachfüllung (Anzahl und Datenmenge)
  function msg(ws, bytes) {
    const t = now();
    const b = ws._bucket || (ws._bucket = { n: 150, bytes: 4e6, t });
    const dt = (t - b.t) / 1000;
    b.t = t;
    b.n = Math.min(150, b.n + dt * 40);
    b.bytes = Math.min(4e6, b.bytes + dt * 700e3);
    b.n -= 1; b.bytes -= bytes || 0;
    return b.n >= 0 && b.bytes >= 0;
  }

  return { headers, allow, connOpen, connClose, msg, CSP };
}

module.exports = { createGuard, CSP };
