const V=require('../public/voicecmd.js');
const pos=["hey dartscan weiter","hey dartskind weiter","dartskin weiter","hey darts kind weiter","hey darts kann weiter","hey dart scan weiter","darts can weiter","hey datenscanner weiter","hey dartscanner weiter","hey dart skin weiter","hey darts kinn weiter","hey dartsken weiter","hey dart sken weiter","dartskön weiter","hey dads can weiter","hey dat scan weiter","hey darts gang weiter","hey dart's kind weiter","hey darts king weiter","hey dartskan weiter","hey dart counter weiter","hey tartscan weiter","hey dartsch kann weiter","hey Darts-Can weiter","Hey Dart Skin, korrigiere 4 auf 18","hey darts kenn zurück","hey dart scam weiter","hey darts scan weiter","hey dash scan weiter","hey darts gun weiter","dartskind korrigiere 4 auf 18","dart skin weiter","darts kind weiter"];
const neg=["das kann ich weiter machen","dort kann man weiter","doch kann er weiter","tatsache weiter","der kann das","dann kann er weiter","das ist ein schöner wurf","die darts sind schön","triple zwanzig","darts","dart","das scan ich","dass kann weiter","daheim weiter","der kind weiter"];
let bad=0;
for(const t of pos){const r=V.parse(t);const ok=r.wake&&r.commands.length; if(!ok){bad++;console.log('MISS',t,JSON.stringify(r.rest));}}
for(const t of neg){const r=V.parse(t);if(r.wake){bad++;console.log('FALSE',t,JSON.stringify(r.rest));}}
require('assert')(bad === 0, 'Aktivierungswort-Varianten: ' + bad + ' Fehler'); console.log('Aktivierungswort-Varianten ok (' + (pos.length + neg.length) + ')');

// v2.5: mehr „Scan“-Varianten nach „Hey“ und mehr Wörter
{
  const pos2 = ['hey dad scan weiter', 'hey start kann weiter', 'hey smart skin weiter', 'hey scan weiter', 'hey skän weiter', 'hey dart weiter', 'hi dartscan weiter', 'okay dart scan weiter', 'hey dark scan weiter', 'hey that scan weiter'];
  for (const t of pos2) { const r = V.parse(t); require('assert')(r.wake && r.commands[0] && r.commands[0].type === 'next', 'Wake v2.5: ' + t + ' -> ' + JSON.stringify(r)); }
  const fk = (d) => !d ? '-' : !d.seg ? 'M' : d.seg === 25 ? (d.mult === 2 ? 'DB' : 'SB') : (d.mult === 3 ? 'T' : d.mult === 2 ? 'D' : 'S') + d.seg;
  const show = (r) => r.commands.map((c) => c.type === 'correct' ? `correct ${c.from ? 'from' + fk(c.from) : c.index == null ? 'last' : c.index} ${fk(c.dart)}` : c.type === 'add' ? 'add ' + fk(c.dart) : c.type).join(' + ');
  const cases = [
    ['hey dartscan zruck', 'undo'], ['hey dartscan weida', 'next'], ['hey dartscan 18 statt 4', 'correct fromS4 S18'],
    ['hey dartscan nicht 4 sondern 18', 'correct fromS4 S18'], ['hey dartscan der zweite war triple 20', 'correct 1 T20'],
    ['hey dartscan das war daneben', 'correct last M'], ['hey dartscan trag dübel 16 ein', 'add D16'], ['hey dartscan fehlwurf', 'add M'],
    ['hey dartscan korrigiere 4 durch 18', 'correct fromS4 S18'], ['hey dartscan triple twenty eintragen', 'add T20'],
    ['hey dartscan korrigiere auf den 20er', 'correct last S20'], ['hey dartscan revanche', 'rematch'], ['hey dartscan startseite', 'home'],
    ['hey dartscan statistik', 'stats'], ['hey dartscan ansage aus', 'mute'], ['hey dartscan bullseye eintragen', 'add DB'],
    ['hey dartscan korrigiere auf tribal zwanzig', 'correct last T20'], ['hey dartscan zurück', 'undo'],
  ];
  let bad = 0;
  for (const [t, want] of cases) { const got = show(V.parse(t)); if (got !== want) { bad++; console.log('FALSCH:', t, '->', got, '(soll', want + ')'); } }
  require('assert')(bad === 0, 'Sprachbefehle v2.5: ' + bad + ' Fehler');
  console.log('Sprachbefehle v2.5 ok (' + (pos2.length + cases.length) + ')');
}
