// Sprachbefehle erkennen – wie bei Siri mit „Hey DartScan“. Beispiele:
//   "Hey DartScan, korrigiere auf Triple 20"            -> letzter Pfeil
//   "Hey DartScan, korrigiere den zweiten Pfeil auf 16"  -> Pfeil 2
//   "Hey DartScan" … (Signalton) … "weiter"             -> Befehl darf kurz danach folgen
//   "Korrigiere 4 auf 18. Korrigiere 13 auf 1"          -> Pfeil mit dem Wert 4 bzw. 13 (geht auch ohne Aktivierungswort)
//   "Korrigiere 4 auf 18 und 13 auf 1"                  -> mehrere auf einmal
//   "Hey DartScan, weiter" / "Hey DartScan, zurück" (das alte "Dartcounter" geht weiterhin)
// Läuft im Browser und in den Tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VoiceCmd = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const NUM = {
    null: 0, eins: 1, ein: 1, eine: 1, einen: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, für: 4, fünf: 5, fuenf: 5, sechs: 6, sex: 6, sieben: 7,
    acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, zwoelf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, fuenfzehn: 15,
    sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19, zwanzig: 20, fünfundzwanzig: 25, fuenfundzwanzig: 25, fünfzig: 50, fuenfzig: 50,
    // Mundart / Spracherkennung schreibt es so
    zwa: 2, zwoa: 2, fia: 4, fünfe: 5, fuenfe: 5, sechse: 6, siebene: 7, siem: 7, sieme: 7, neune: 9, zehne: 10, elfe: 11, zwölfe: 12, zwoelfe: 12,
    sechzehne: 16, siebzig: 17, sibzehn: 17, zwanzge: 20, zwanzg: 20, zwanzich: 20, zwanzigste: 20,
    // englisch ("Triple twenty")
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, fifty: 50,
  };
  const MULT = [
    [/^(?:triple|tripel|tripple|trippel|treble|trebel|triebel|tribble|tribbel|tribal|tripl|triple?s|tripels?|dreifach|dreifache[nrs]?|dreifachen|t)$/, 3],
    [/^(?:double|doubles|doppel|doppelt|doppelte[nrs]?|doppler|dopple|dobble|dobbel|dobel|dabble|dabbel|dabel|dubble|dubel|dübel|duebel|doble|zweifach|zweifache[nrs]?|d)$/, 2],
    [/^(?:single|singles|singel|simple|einfach|einfache[nrs]?|einzel|einzelne[nrs]?|s)$/, 1],
  ];
  const ORD = [
    [/^(?:erste[nrms]?|1\.)$/, 0],
    [/^(?:zweite[nrms]?|2\.)$/, 1],
    [/^(?:dritte[nrms]?|3\.)$/, 2],
    [/^(?:letzte[nrms]?)$/, null],
  ];
  const VERB_CORRECT = /\b(?:korrigier\w*|korigier\w*|korriegier\w*|korrektur|korrigiere|änder\w*|aender\w*|setz\w*|stell\w*|mach\w*|ersetz\w*|tausch\w*|verbesser\w*)\b/;
  const VERB_DIRECT = /\b(?:korrigier\w*|korigier\w*|änder\w*|aender\w*)\b/; // eindeutig genug für Befehle ohne Aktivierungswort
  const VERB_ADD = /\b(?:eintrag\w*|trag\w*|hinzu\w*|notier\w*|zähl\w*|zaehl\w*|dazu|geworfen|getroffen|schreib\w*)\b/;
  // weitere Befehle (nur nach „Hey DartScan“)
  const CMD = [
    [/\b(?:weiter|weida|weita|weidda|witter|nächster|naechster|nächste|naechste|next|fertig|wechsel\w*|spielerwechsel|passt|bestätig\w*|bestaetig\w*|los geht s|weiter geht s)\b/, 'next'],
    [/\b(?:zurück|zurueck|zruck|zrück|zurick|zurrück|rückgängig|rueckgaengig|undo|lösch\w*|loesch\w*|storn\w*|streich\w*|entfern\w*|zurücknehm\w*|zuruecknehm\w*)\b/, 'undo'],
  ];
  const CMD_EXTRA = [
    [/\b(?:revanche|rematch|nochmal|noch mal|neues spiel|neu starten|neustart|nochmal spielen|noch ein spiel)\b/, 'rematch'],
    [/\b(?:startseite|start seite|hauptmenü|hauptmenue|menü|menue|home|homescreen|startbildschirm|start bildschirm)\b/, 'home'],
    [/\b(?:statistik\w*|statistic\w*|stats|auswertung)\b/, 'stats'],
    [/\b(?:ansage (?:aus|stopp|stop)|sei (?:still|leise)|ruhe|stumm|leise|ton aus)\b/, 'mute'],
    [/\b(?:ansage (?:an|ein)|ton an|sprich|laut)\b/, 'unmute'],
    [/\b(?:hilfe|help|was kann ich sagen|befehle)\b/, 'help'],
    [/\b(?:fehlwurf|daneben geworfen|vorbei geworfen)\b/, 'miss'],
  ];

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/ß/g, 'ss')
      .replace(/(\d)\.(?=\s|$)/g, '$1. ')
      .replace(/[^\p{L}\d. ]+/gu, ' ')
      .replace(/\b([tds])\s?-?(\d{1,2})\b/g, '$1 $2') // "T20" -> "t 20"
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ---------- Aktivierungswort, unscharf (Spracherkennung hört aus der Entfernung oft "Dart Kanter", "Kartcounter" …) ----------
  function lev(a, b) {
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > 4) return 99;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  // „DartScan“ (gesprochen „Dart-Skän“) – so schreibt es die Spracherkennung oft: "Dart Scan", "Darts kann", "Datenscanner",
  // "Dartskind", "Dartskin", "Darts Kinn", "Dart Sken" … Deshalb vergleichen wir nach Klang statt nach Buchstaben.
  const WAKES = ['dartscan', 'dartskan', 'dartskän', 'dartskaen', 'dartsken', 'dartscanner', 'dartsscan', 'datenscanner', 'dartscen',
    'dartskin', 'dartskind', 'dartscounter', 'dartcounter', 'dartcount', 'dartkounter'];
  // Lautschrift light: gleich klingende Schreibweisen vereinheitlichen
  function sound(w) {
    return w.replace(/ä|ae/g, 'e').replace(/ö|oe/g, 'o').replace(/ü|ue/g, 'u').replace(/ß/g, 's')
      .replace(/sch/g, 's').replace(/ck|c|q|g(?=[aeiou])/g, 'k').replace(/sg/g, 'sk').replace(/th/g, 't').replace(/dt/g, 't')
      .replace(/ph/g, 'f').replace(/y/g, 'i').replace(/(.)\1+/g, '$1');
  }
  const WAKE_KEYS = WAKES.map(sound);
  // Muster: "Dart(s)/Dat(s)/Tart(s)" + "sk"/"sc" + Vokal + kurzer Rest (kan, kin, kind, ken, kän, kanner, kounter …)
  const WAKE_RE = /^[dt][aeo]h?(?:r[dt]?|[dt])s{1,2}k[aeiou]{1,2}[a-z]{0,4}$/;
  const HEY_RE = /^(?:hey|hei|hai|he|ey|hej|hay|hi|hä|hallo|okay|ok|ok\.|servus|hallöchen)$/;
  // „Scan“ wird oft als eigenes Wort und sehr unterschiedlich geschrieben: scan, skan, skän, sken, skin, kann, can, ken, gen, scam …
  const SCAN_RE = /^(?:s|sch|z)?[kcg]h?[aeiouäöüy]{1,2}h?(?:n{1,2}|m|ng|nd|nk)(?:e|er|en|ner)?$/;
  // „Dart“ wird zu dart, darts, dad, dat, dark, bart, part, start, smart, tart, that … (nach „Hey“)
  const DART_RE = /^(?:d|t|b|p|st|sm)h?[aeoäöu]h?(?:r[dtk]?|[dtk])(?:s{1,2}|sch)?$/;
  // Ist dieses (zusammengezogene) Wort ein „DartScan“? strict = ohne „Hey“ davor
  // Abstand zum Aktivierungswort (0 = sicher) oder -1 = keins
  function wakeScore(joined, afterHey) {
    if (joined.length < 6 || joined.length > 15) return -1;
    if (/\d/.test(joined)) return -1;
    if (!/^[dtk]/.test(joined)) return -1; // muss mit d/t/k beginnen (dart, tart, kart) – sonst zu viele Zufallstreffer
    const k = sound(joined);
    if (!k.includes('k')) return -1; // „Scan/Skin/Kann“ hat immer einen k-Laut ("darts sind" ist kein Aktivierungswort)
    if (/^[dt]/.test(k) && WAKE_RE.test(k)) return 0;
    const d = Math.min(...WAKE_KEYS.map((w) => lev(k, w)));
    if (d <= (k.length >= 10 ? 3 : 1)) return d;
    return afterHey && d <= 3 ? d : -1; // nach „Hey“ großzügiger
  }
  const isWake = (joined, afterHey) => wakeScore(joined, afterHey) >= 0;
  // Liefert die Position (Zeichen) direkt hinter dem Aktivierungswort oder -1
  function findWake(t) {
    const words = t.split(' ');
    let pos = 0;
    const starts = words.map((w) => { const s = pos; pos += w.length + 1; return s; });
    for (let i = 0; i < words.length; i++) {
      const afterHey = i > 0 && HEY_RE.test(words[i - 1]);
      if (afterHey) {
        const w1 = words[i].replace(/\./g, ''), w2 = (words[i + 1] || '').replace(/\./g, '');
        // „Hey Dad Scan“, „Hey Start Kann“, „Hey Smart Skin“ …
        if (DART_RE.test(w1) && w2 && SCAN_RE.test(w2)) return starts[i + 1] + words[i + 1].length;
        // „Hey Scan“ / „Hey Skän“ (Dart verschluckt) oder „Hey Dart(s)“ (Scan verschluckt)
        if ((/^s/.test(w1) && SCAN_RE.test(w1) && /^(?:sc|sk|sz)/.test(w1)) || /^(?:dart|darts|dartz|daat|daad)$/.test(w1)) return starts[i] + words[i].length;
      }
      // beste passende Zusammenziehung ("darts kind" vor "darts"); bei gleich guter die längere – aber nie das
      // nächste Wort schlucken, wenn es ohne schon sicher passt ("dartscan zurück" bleibt „dartscan“ + „zurück“)
      let best = -1, bestD = 99;
      for (let k = i; k < Math.min(words.length, i + 3); k++) {
        const joined = words.slice(i, k + 1).join('').replace(/\./g, '');
        const d = wakeScore(joined, afterHey);
        if (d >= 0 && d < bestD) { best = k; bestD = d; }
        if (bestD === 0) break;
      }
      if (best >= 0) return starts[best] + words[best].length;
    }
    return -1;
  }

  // Feld aus Text, z. B. "triple 20", "doppel sechzehn", "bull", "daneben" -> {seg, mult} oder null
  function parseField(text) {
    const t = normalize(text).replace(/\./g, ' ').replace(/\s+/g, ' ').trim(); // "18." am Satzende ist keine Ordnungszahl
    if (!t) return null;
    if (/\b(?:miss|mis|daneben|vorbei|nichts|nix|nüx|kein treffer|keine punkte|kein punkt|null|0|fehlwurf|verfehlt|neben|draussen|draußen)\b/.test(t)) return { seg: 0, mult: 0 };
    if (/\b(?:bull|bulls|bullseye|bullauge|bullen|bulle|boll|pull|buhl|bool|mitte|zentrum|bullsai|bullsei)\b/.test(t)) {
      if (/\b(?:single|einfach|einfaches|25|fünfundzwanzig|fuenfundzwanzig|grün|gruen|aussen|äusseres|kleines)\b/.test(t)) return { seg: 25, mult: 1 };
      return { seg: 25, mult: 2 };
    }
    const tokens = t.split(' ');
    let mult = null, num = null;
    for (let i = 0; i < tokens.length; i++) {
      const w = tokens[i];
      const m = MULT.find(([re]) => re.test(w));
      if (m && mult == null) { mult = m[1]; continue; }
      let n = null;
      if (/^\d{1,2}$/.test(w)) n = Number(w);
      else if (/^\d{1,2}er$/.test(w)) n = Number(w.slice(0, -2)); // „20er“
      else if (!(w in NUM) && /er$/.test(w) && w.slice(0, -2) in NUM && NUM[w.slice(0, -2)] >= 2) n = NUM[w.slice(0, -2)]; // „Zwanziger“, „Sechzehner“
      else if (w in NUM) {
        if (/^ein(e|en)?$/.test(w) && tokens[i + 1] && MULT.some(([re]) => re.test(tokens[i + 1]))) continue; // Artikel
        n = NUM[w];
      } else if (/und/.test(w)) {
        const parts = w.split('und');
        if (parts.length === 2 && parts[0] in NUM && parts[1] in NUM) n = NUM[parts[0]] + NUM[parts[1]];
      }
      if (n != null && num == null) num = n;
    }
    if (num == null) return null;
    if (num === 25) return { seg: 25, mult: mult === 2 ? 2 : 1 };
    if (num === 50) return { seg: 25, mult: 2 };
    if (num === 0) return { seg: 0, mult: 0 };
    if (num >= 1 && num <= 20) return { seg: num, mult: mult || 1, explicitMult: mult != null };
    return null;
  }

  function parseIndex(text) {
    const t = normalize(text);
    for (const w of t.split(' ')) {
      const o = ORD.find(([re]) => re.test(w));
      if (o) return { found: true, index: o[1] };
    }
    const m = t.match(/\bpfeil (eins|zwei|drei|1|2|3)\b/);
    if (m) return { found: true, index: { eins: 0, 1: 0, zwei: 1, 2: 1, drei: 2, 3: 2 }[m[1]] };
    return { found: false, index: null };
  }

  // Ein einzelner Befehl (ein Satzteil). verb: geerbtes Verb aus dem vorherigen Satzteil ("… und 13 auf 1")
  function parseOne(text, inherit) {
    const t = normalize(text);
    if (!t) return null;
    // „nicht 4 sondern 18“, „18 statt 4“, „18 anstatt 4“: Korrektur ohne Verb
    let m = t.match(/^(.*?)\bnicht\b(.+?)\bsondern\b(.+)$/);
    if (m) {
      const from = parseField(m[2]), dart = parseField(m[3]);
      if (from && dart) { const idx = parseIndex(m[1]); return { type: 'correct', index: idx.index, from: idx.found ? null : from, dart, explicitIndex: idx.found }; }
    }
    m = t.match(/^(.+?)\b(?:statt|anstatt|anstelle von|anstelle|stattdessen)\b(.+)$/);
    if (m) {
      const dart = parseField(m[1].replace(VERB_CORRECT, ' ')), from = parseField(m[2]);
      if (from && dart) return { type: 'correct', index: null, from, dart, explicitIndex: false };
    }
    const verbCorrect = VERB_CORRECT.test(t) || (inherit === 'correct' && /\bauf\b/.test(t));
    const verbAdd = !verbCorrect && (VERB_ADD.test(t) || inherit === 'add');
    if (!verbCorrect && !verbAdd) for (const [re, type] of CMD_EXTRA) if (re.test(t)) return { type: type === 'miss' ? 'add' : type, dart: type === 'miss' ? { seg: 0, mult: 0 } : undefined };
    if (!verbCorrect) for (const [re, type] of CMD) if (re.test(t)) return { type };
    // „der zweite war Triple 20“, „das war Doppel 16“, „der letzte ist daneben“
    const was = !verbCorrect && !verbAdd && t.match(/^(.*?)\b(?:war|wäre|waere|ist|is|warn|waren)\b(.*)$/);
    if (was && parseField(was[2])) {
      const idx = parseIndex(was[1]);
      let from = null;
      if (!idx.found) from = parseField(was[1].replace(/\b(?:den|dem|die|das|der|pfeil|bitte|mal|von|es|des)\b/g, ' '));
      return { type: 'correct', index: idx.index, from, dart: parseField(was[2]), explicitIndex: idx.found };
    }
    const split = t.match(/^(.*?)\b(?:auf|zu|in|nach|durch|gegen|zur)\b(.*)$/);
    const left = (split ? split[1] : '').replace(VERB_CORRECT, ' ');
    const right = split ? split[2] : t;
    let field;
    if (split) field = parseField(right);
    else field = parseField(right.replace(VERB_CORRECT, ' ').replace(VERB_ADD, ' ').replace(/\b(?:erste[nrms]?|zweite[nrms]?|dritte[nrms]?|letzte[nrms]?|[123]\.)\b/g, ' ').replace(/\bpfeil\b(\s(?:eins|zwei|drei|1|2|3)\b)?/g, ' '));
    if (!field) return verbCorrect || verbAdd ? { type: 'unknown', text: t } : null;
    if (verbAdd) return { type: 'add', dart: field };
    // Welcher Pfeil? Ordnungszahl ("den zweiten") oder sein bisheriger Wert ("4", "Triple 20")
    const idx = parseIndex(left);
    let from = null;
    if (!idx.found) {
      const l = left.replace(/\b(?:den|dem|die|das|der|pfeil|bitte|mal|von|die)\b/g, ' ');
      from = parseField(l);
    }
    return { type: 'correct', index: idx.index, from, dart: field, explicitIndex: idx.found };
  }

  // Befehlstext (ohne Aktivierungswort) in einzelne Befehle zerlegen
  function parseCommands(text) {
    let t = normalize(text);
    if (!t) return [];
    // vor jedem weiteren Verb und an Satzzeichen/"und"/"dann" trennen
    t = t.replace(/\s(?=(?:korrigier|korigier|änder|aender)\w*\b)/g, ' | ').replace(/\s(?:und|dann|danach|sowie|und dann)\s/g, ' | ').replace(/(?<!\d)\.\s/g, ' | ');
    const out = [];
    let inherit = null;
    for (const part of t.split('|')) {
      const c = parseOne(part, inherit);
      if (!c) continue;
      if (c.type === 'correct') inherit = 'correct';
      else if (c.type === 'add') inherit = 'add';
      out.push(c);
    }
    return out;
  }
  const parseCommand = (text) => parseCommands(text)[0] || null;

  // Ganze Spracheingabe auswerten.
  // opts.direct: Korrektur-Befehle ("Korrigiere 4 auf 18") auch ohne Aktivierungswort annehmen
  function parse(text, opts = {}) {
    const t = normalize(text);
    const end = findWake(t);
    if (end >= 0) {
      const rest = t.slice(end).trim();
      const commands = parseCommands(rest);
      return { wake: true, direct: false, commands, command: commands[0] || null, rest };
    }
    if (opts.direct && VERB_DIRECT.test(t) && /\bauf\b/.test(t)) {
      const commands = parseCommands(t).filter((c) => c.type === 'correct');
      if (commands.length) return { wake: false, direct: true, commands, command: commands[0], rest: t };
    }
    return { wake: false, direct: false, commands: [], command: null, rest: t };
  }

  // Pfeil für "from" finden: zuerst exakt (Triple 20), dann nur die Zahl (4 = S4, D4 oder T4)
  function matchDart(darts, from, skip = []) {
    if (!from) return -1;
    const free = (i) => !skip.includes(i);
    const exact = darts.findIndex((d, i) => free(i) && d && d.seg === from.seg && (d.mult === from.mult || (!from.explicitMult && from.seg === 25)) && (from.explicitMult || from.seg === 25 || from.seg === 0 || d.mult === 1));
    if (exact >= 0) return exact;
    if (from.explicitMult) return -1;
    return darts.findIndex((d, i) => free(i) && d && d.seg === from.seg);
  }

  function label(d) {
    if (!d || !d.seg) return 'Daneben';
    if (d.seg === 25) return d.mult === 2 ? 'Bull' : 'Single Bull';
    return (d.mult === 3 ? 'Triple ' : d.mult === 2 ? 'Doppel ' : '') + d.seg;
  }

  return { parse, parseCommand, parseCommands, parseField, normalize, label, findWake, isWake, sound, matchDart };
});
