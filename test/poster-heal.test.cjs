// node test/poster-heal.test.cjs
// poster-heal: each poster from one of the cacheable hosts (CUB's mirror / imagetmdb.com, by its path), every retry of it
// from the next host, a failing host set aside — never nl/de/pl or image.tmdb.org for a card (cut or dead on the TV line).
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'poster-heal.js'), 'utf8');

function load(dead, cub) {
  const checks = [];
  const logs = [];
  const Lampa = { Manifest: { cub_domain: cub || 'cubnotrip.top' }, TMDB: { image: (u) => u, broken: () => {} } };
  const window = { Lampa, addEventListener() {} };
  const document = { addEventListener() {}, querySelectorAll: () => [] };
  // a host check: a dead host errors, a live one loads (synchronously; the plugin sets onload/onerror before src)
  function Image() {}
  Object.defineProperty(Image.prototype, 'src', { set(u) { if (!u) return; checks.push(u); const bad = (dead || []).some((h) => u.indexOf(h) === 0); this.naturalWidth = bad ? 0 : 92; bad ? this.onerror && this.onerror() : this.onload && this.onload(); }, get() { return ''; } });
  const noop = () => 0;
  new Function('window', 'Lampa', 'document', 'Image', 'location', 'console', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'localStorage', src)(
    window, Lampa, document, Image, { protocol: 'http:' }, { log: (...a) => logs.push(a.join(' ')) }, noop, noop, noop, noop, null);
  const host = (p) => Lampa.TMDB.image(p).replace(p, '');
  return { Lampa, host, logs, checks };
}

let failed = 0;
function check(title, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + title + (ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
}

// 2026-11-20 from the TV's line: nl.imagetmdb.com connects but never answers (cut on the line; 200 through a VPN),
// de dead since 11-16; CUB's mirror 0.39 s and imagetmdb.com (Cloudflare) 0.54 s for 12 posters at once, both with
// `Cache-Control: max-age=31919000`; byskaz 0.19 s without cache headers
const CA = 'https://imagetmdb.cubnotrip.top/', CF = 'http://imagetmdb.com/', BY = 'http://lampa.byskaz.ru/tmdb/img/';
const NL = 'http://nl.imagetmdb.com/', PL = 'http://pl.imagetmdb.com/', CHECK = /t\/p\/w300\/8Gxv8gSFCU0XGDykEGv7zR1n2ua\.jpg\?r=/;
const posters = Array.from({ length: 200 }, (_, i) => `t/p/w300/poster${i}.jpg`);
let t = load();
const first = posters.map((p) => t.host(p));
check('every poster from cub or imagetmdb.com (both cache for a year)', first.every((h) => h === CA || h === CF), true);
const cub = first.filter((h) => h === CA).length;
check('split about half and half', cub > 70 && cub < 130, true);
check('the same poster always from the same host (cache hits)', posters.map((p) => t.host(p)), first);
check('Lampa’s double slash normalised', t.Lampa.TMDB.image('t/p/w300//poster1.jpg'), first[1] + 't/p/w300/poster1.jpg');

// one poster fails: each of Lampa's retries goes to the next host
const p = posters[0], order = [t.host(p)];
for (let i = 0; i < 4; i++) { t.Lampa.TMDB.broken(order[order.length - 1] + p); order.push(t.host(p)); }
const other = order[0] === CA ? CF : CA;
check('retries: the other cacheable host, byskaz, then round again', order, [order[0], other, BY, order[0], other]);
check('other posters keep their host', posters.slice(1, 50).map((x) => t.host(x)), first.slice(1, 50));
check('while the first two answer: never nl/de/pl or image.tmdb.org for a card', order.concat(first).some((h) => /(nl|de|pl)\.imagetmdb|image\.tmdb\.org/.test(h)), false);
// Lampa's mirror moves with the network (core Mirrors: cub.best, cub.black, durex.monster, cubnotrip.top). Its image
// host is third in line: taken only when one of the first two does not answer
t = load([], 'durex.monster');
check('all hosts answer: Timeweb mirror + imagetmdb.com, whatever mirror Lampa is on', posters.map((x) => t.host(x)), first);
t = load([CF], 'durex.monster');
check('imagetmdb.com out: its half comes from the mirror Lampa is on', [...new Set(posters.map((x) => t.host(x)))].sort(), [CA, 'https://imagetmdb.durex.monster/'].sort());
t = load([CF, 'https://imagetmdb.cub.best/'], 'cub.best');
check('Cloudflare out (imagetmdb.com and cub.best): Timeweb mirror + nl', [...new Set(posters.map((x) => t.host(x)))].sort(), [CA, NL].sort());
t = load([CF, 'https://imagetmdb.cub.best/', NL, PL], 'cub.best');
check('only the Timeweb mirror answers: every poster from it…', posters.every((x) => t.host(x) === CA), true);
t.Lampa.TMDB.broken(CA + posters[5]);
check('…and its retry from byskaz', t.host(posters[5]), BY);
check('the check is a real poster (38 KB), not a thumbnail a cut line lets through', t.checks.length > 0 && t.checks.every((u) => CHECK.test(u)), true);
t = load();

// back from the player: Lampa's 15-s timer fails a whole screen at once, nl and de are fine → nothing set aside
t = load([]);
const screen = posters.slice(0, 20);
screen.forEach((x) => t.Lampa.TMDB.broken(t.host(x) + x));
check('burst of timeouts with live hosts: cub and imagetmdb.com stay in', posters.slice(100, 140).every((x) => [CA, CF].includes(t.host(x))), true);
// nl really dead: 8 errors → checked → set aside, its posters go to de
const dying = []; t = load(dying);
const onCa = posters.filter((x) => t.host(x) === CA);
dying.push(CA);
for (let i = 0; i < 8; i++) t.Lampa.TMDB.broken(CA + onCa[i]);
check('cub dies → set aside, its untouched posters from the two that answer (imagetmdb.com, nl)', [onCa.length > 70, onCa.slice(10, 30).map((x) => t.host(x)).every((h) => h === CF || h === NL)], [true, true]);
check('logged', t.logs.some((l) => /set aside/.test(l)), true);
t = load([]);
const atStart = t.checks.length;
for (let i = 0; i < 7; i++) t.Lampa.TMDB.broken(CA + onCa[i]);
check('7 errors in 10 s: no check yet; the 8th checks cub', [t.checks.length - atStart, (t.Lampa.TMDB.broken(CA + onCa[7]), t.checks.length - atStart)], [0, 1]);
// a retry never goes to the host that just failed, even when that failure set it aside
t = load([BY]);
const q = posters[3], seen = [t.host(q)];
for (let i = 0; i < 2; i++) { t.Lampa.TMDB.broken(seen[seen.length - 1] + q); seen.push(t.host(q)); }
for (let i = 0; i < 8; i++) t.Lampa.TMDB.broken(BY + posters[150 + i]);
t.Lampa.TMDB.broken(seen[seen.length - 1] + q); seen.push(t.host(q));
check('no host twice in a row for one poster', seen.every((h, i) => i === 0 || h !== seen[i - 1]), true);

// ---- time: a set-aside host comes back only after it answered; one hung check does not set a host aside ----
// a world with a clock: timers fire on tick(); per host the check image loads, errors, or hangs (answers[host] is a list
// of outcomes taken one per check, the last one repeats)
function load2(answers, imgs, store) {
  let now = 1e6; const timers = []; const checks = []; const logs = [];
  const Lampa = { Manifest: { cub_domain: 'cubnotrip.top' }, TMDB: { image: (u) => u, broken: () => {} } };
  const window = { Lampa, addEventListener() {} };
  const document = { addEventListener() {}, querySelectorAll: (sel) => (sel === '.card__img' ? imgs || [] : []) };
  const FakeDate = { now: () => now };
  function Image() {}
  Object.defineProperty(Image.prototype, 'src', { set(u) {
    if (!u) return;
    checks.push(u);
    const host = Object.keys(answers).filter((h) => u.indexOf(h) === 0)[0];
    const list = host ? answers[host] : ['ok'];
    const what = list.length > 1 ? list.shift() : list[0];
    if (what === 'hang') return;
    this.naturalWidth = what === 'ok' ? 92 : 0;
    what === 'ok' ? this.onload && this.onload() : this.onerror && this.onerror();
  }, get() { return ''; } });
  const setT = (fn, ms) => { timers.push({ at: now + ms, fn }); return timers.length; };
  const clearT = (id) => { if (timers[id - 1]) timers[id - 1].fn = null; };
  const localStorage = { getItem: (k) => (store && k in store ? store[k] : null), setItem: (k, v) => { if (store) store[k] = String(v); } };
  new Function('window', 'Lampa', 'document', 'Image', 'location', 'console', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date', 'localStorage', src)(
    window, Lampa, document, Image, { protocol: 'http:' }, { log: (...a) => logs.push(a.join(' ')) }, setT, () => 0, clearT, () => {}, FakeDate, localStorage);
  const tick = (ms) => { now += ms; timers.forEach((t) => { if (t.fn && t.at <= now) { const f = t.fn; t.fn = null; f(); } }); };
  return { host: (p) => Lampa.TMDB.image(p).replace(p, ''), checks, logs, tick, answers };
}
const MIN = 60 * 1000, OUT = { [NL]: ['dead'], [PL]: ['dead'] }; // in these: nl and pl out, so imagetmdb.com is the only other host
// nl dead at start → set aside; 10 min later it is still dead
t = load2({ [CA]: ['dead'], ...OUT });
const mine = posters.filter((x) => first[posters.indexOf(x)] === CA).slice(0, 20);
check('cub dead at start: its posters go to imagetmdb.com', mine.every((x) => t.host(x) === CF), true);
t.tick(11 * MIN);
let before = t.checks.filter((u) => u.indexOf(CA) === 0).length;
check('10 min later, still dead: its posters still go to imagetmdb.com — the set-aside does not just run out', mine.every((x) => t.host(x) === CF), true);
check('…and cub was asked again (a check, not a poster)', t.checks.filter((u) => u.indexOf(CA) === 0).length > before && t.checks.every((u) => CHECK.test(u)), true);
// nl dead at start, alive 10 min later: back in once it answered
t = load2({ [CA]: ['dead', 'dead', 'ok'], ...OUT });
t.tick(11 * MIN);
t.host(mine[0]);
check('10 min later cub answers the check: its posters are back on cub', mine.every((x) => t.host(x) === CA), true);
// one hung check on a healthy host (a stalled connection, not a dead host)
t = load2({ [CA]: ['hang', 'ok'], ...OUT });
t.tick(8000);
check('one hung check, the second answers: cub is not set aside', [mine.every((x) => t.host(x) === CA), t.logs.some((l) => /set aside/.test(l) && l.indexOf(CA) >= 0)], [true, false]);
t = load2({ [CA]: ['hang'], ...OUT });
t.tick(8000); t.tick(8000);
check('two hung checks in a row: set aside', [mine.every((x) => t.host(x) === CF), t.logs.some((l) => /set aside/.test(l) && l.indexOf(CA) >= 0)], [true, true]);
// while the re-check of a set-aside host is still in flight, the host stays aside; one check at a time
t = load2({ [CA]: ['dead', 'dead', 'hang'], ...OUT });
t.tick(11 * MIN);
before = t.checks.filter((u) => u.indexOf(CA) === 0).length;
const during = mine.map((x) => t.host(x));
check('re-check in flight: posters still go to imagetmdb.com, and cub is asked once, not once per poster', [during.every((h) => h === CF), t.checks.filter((u) => u.indexOf(CA) === 0).length - before], [true, 1]);
t.tick(16000);
before = t.checks.filter((u) => u.indexOf(CA) === 0).length;
check('the re-check failed: aside for another 10 min, no check on every poster', [mine.every((x) => t.host(x) === CF), t.checks.filter((u) => u.indexOf(CA) === 0).length - before], [true, 0]);
// posters given up on during an outage get their tries again when a host is back
const stuck = [{ __heal: 3 }, { __heal: 4 }];
t = load2({ [CA]: ['dead', 'dead', 'ok'], ...OUT }, stuck);
t.tick(11 * MIN);
t.host(mine[0]);
check('a host is back → posters that had used up their 3 tries are tried again', stuck.map((i) => i.__heal), [0, 0]);

// ---- the hosts set aside are remembered for the next start ----
const KEY = 'lampa_tv_poster_down';
let store = {};
t = load2({ [CF]: ['hang'] }, null, store);
t.tick(8000); t.tick(8000);
check('a host set aside is written down', JSON.parse(store[KEY]), [CF]);
// next start on the same line: imagetmdb.com is still cut — its check hangs — and no poster waits for it meanwhile
t = load2({ [CF]: ['hang'] }, null, store);
check('next start: aside from the first poster on, before its check has answered', posters.some((x) => t.host(x) === CF), false);
check('…its half comes from the next host that answers (nl)', [...new Set(posters.map((x) => t.host(x)))].sort(), [CA, NL].sort());
// next start in the other network: it answers the check at once and is back
t = load2({}, null, store);
check('next start where it answers: back in, and no longer written down', [posters.map((x) => t.host(x)), JSON.parse(store[KEY])], [first, []]);
process.exitCode = failed ? 1 : 0;
