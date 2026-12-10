// node test/spare-parser.test.cjs
// ru-torrents 12) spare parsers: jr.maxvol.pro and jac.black are asked through Lampa's own Parser.jackett when the
// configured parser fails, finds nothing or only a few releases, or has not answered in SPARE_AFTER; their releases
// are joined to the configured parser's and one answer reaches Lampa.
// TV 2026-12-10: jac.red found 0 for «Jackass 3D / Чудаки 3D» (it finds them as «Чудаки 3»), jr.maxvol.pro 8, jac.black 4
// (2 of them from yts, 96 seeders); jac-red.ru, the spare till then, did not answer at all from the TV's network.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'ru-torrents.js'), 'utf8');
const body = src.slice(src.indexOf('        var SPARES = '), src.indexOf('        function run(params, oncomplite, onerror)'));

let failed = 0;
function check(title, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + title + (ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
}

const A = 'https://jr.maxvol.pro', B = 'http://jac.black';
// main / a / b: { ok: json } | { err: 'x' } | { never: true }, `after` = ms from the moment it was asked;
// a fake clock runs the timers in order. Returns what reached Lampa, when, and who was asked.
function scenario(main, a, b, type) {
  let now = 0; const queue = []; const calls = [];
  const later = (ms, fn) => { const t = { at: now + ms, fn, off: false }; queue.push(t); return t; };
  const answer = (spec, ok, err) => { if (!spec || spec.never) return; later(spec.after || 0, () => (spec.ok ? ok(spec.ok) : err(spec.err))); };
  const Lampa = {
    Storage: { field: () => type || 'jackett' },
    Parser: { jackett: (params, base, key, rank, ok, err) => { calls.push(base); answer(base === A ? a : b, ok, err); } },
  };
  const orig = (params, ok, err) => { calls.push('main'); answer(main, ok, err); };
  const ask = new Function('Lampa', 'orig', 'setTimeout', 'clearTimeout', 'console', body + 'return ask;')(
    Lampa, orig, (fn, ms) => later(ms, fn), (t) => { if (t) t.off = true; }, { log: () => {} });
  const got = [];
  ask({ search: 'x' }, (json) => got.push('ok:' + json.Results.map((r) => r.from).join('') + '@' + now), (e) => got.push('err:' + e + '@' + now));
  while (queue.length) { queue.sort((x, y) => x.at - y.at); const t = queue.shift(); now = t.at; if (!t.off) t.fn(); }
  return { got, calls };
}
// n releases marked with the parser they came from: m = configured, a = jr.maxvol.pro, b = jac.black
const R = (n, from) => ({ Results: Array.from({ length: n }, () => ({ from })), jacred: true });
const ALL = ['main', A, B];

check('enough releases → as they are, spares never asked', scenario({ ok: R(12, 'm'), after: 500 }, { ok: R(9, 'a') }, { ok: R(9, 'b') }),
  { got: ['ok:mmmmmmmmmmmm@500'], calls: ['main'] });
check('nothing found (Jackass 3D on jac.red) → both spares asked, their releases joined', scenario({ ok: R(0), after: 400 }, { ok: R(3, 'a'), after: 700 }, { ok: R(2, 'b'), after: 1900 }),
  { got: ['ok:aaabb@2300'], calls: ALL });
check('only a few found → the spares\' releases are added to them', scenario({ ok: R(3, 'm'), after: 400 }, { ok: R(2, 'a'), after: 700 }, { ok: R(4, 'b'), after: 1900 }),
  { got: ['ok:mmmaabbbb@2300'], calls: ALL });
check('the configured parser fails → the spares\' releases', scenario({ err: 'down', after: 300 }, { ok: R(4, 'a'), after: 400 }, { ok: R(1, 'b'), after: 500 }),
  { got: ['ok:aaaab@800'], calls: ALL });
check('a few found, one spare hangs → not waited for longer than 4 s', scenario({ ok: R(3, 'm'), after: 400 }, { ok: R(2, 'a'), after: 700 }, { never: true }),
  { got: ['ok:mmmaa@4400'], calls: ALL });
check('a few found, both spares fail → the few, no error', scenario({ ok: R(3, 'm'), after: 400 }, { err: 'x', after: 100 }, { err: 'y', after: 200 }),
  { got: ['ok:mmm@600'], calls: ALL });
check('nobody finds anything → the empty answer (no error)', scenario({ ok: R(0), after: 300 }, { ok: R(0), after: 400 }, { ok: R(0), after: 500 }),
  { got: ['ok:@800'], calls: ALL });
check('everybody fails → Lampa\'s error', scenario({ err: 'down', after: 300 }, { err: 'd2', after: 400 }, { err: 'd3', after: 500 }),
  { got: ['err:down@800'], calls: ALL });
check('configured parser silent 6 s → spares asked and used', scenario({ never: true }, { ok: R(3, 'a'), after: 500 }, { ok: R(1, 'b'), after: 900 }),
  { got: ['ok:aaab@6900'], calls: ALL });
check('…one of them hangs too → the other one\'s releases 4 s later', scenario({ never: true }, { ok: R(3, 'a'), after: 500 }, { never: true }),
  { got: ['ok:aaa@10000'], calls: ALL });
check('configured parser slow, but answers with enough before the spares → it alone, once', scenario({ ok: R(12, 'm'), after: 6200 }, { ok: R(3, 'a'), after: 900 }, { ok: R(3, 'b'), after: 900 }),
  { got: ['ok:mmmmmmmmmmmm@6200'], calls: ALL });
check('spares first after 6 s, configured parser later → the spares, once', scenario({ ok: R(12, 'm'), after: 9000 }, { ok: R(3, 'a'), after: 100 }, { ok: R(2, 'b'), after: 200 }),
  { got: ['ok:aaabb@6200'], calls: ALL });
check('spares empty first, configured parser later with releases → its releases', scenario({ ok: R(6, 'm'), after: 9000 }, { ok: R(0), after: 100 }, { ok: R(0), after: 200 }),
  { got: ['ok:mmmmmm@9000'], calls: ALL });
check('parser type is not Jackett → Lampa as is', scenario({ err: 'down', after: 300 }, { ok: R(7, 'a') }, { ok: R(7, 'b') }, 'torrserver'),
  { got: ['err:down@300'], calls: ['main'] });
process.exitCode = failed ? 1 : 0;
