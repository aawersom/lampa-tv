/*
 * Lampa: posters — each poster from a host that keeps it, another host for every retry — owner's TV tweak (Lampa 3.x).
 * 1) Hosts. Lampa takes posters from image.tmdb.org unless its geo check says RU/BY; from the TV's line image.tmdb.org
 *    resolves to 127.0.0.1 (router DNS) and Cloudflare/OVH answers come at 10–11 s a poster (pl.imagetmdb.com,
 *    imagetmdb.com; 12 posters each, curl on the TV, 2026-10-24). What did work, 12 of 12 even 12 at once:
 *    lampa.byskaz.ru/tmdb/img 0.07 s, nl.imagetmdb.com 0.3 s, de.imagetmdb.com 0.4 s, imagetmdb.<cub> 10 of 12.
 *    nl, de and CUB send `Cache-Control: max-age=31919000`, byskaz sends no cache headers at all: with byskaz picked
 *    as «fastest» (1.1–1.3) the WebView fetched every poster again on every screen.
 *    2026-11-20 (1.6.0) the line changed: nl.imagetmdb.com connects but never answers (cut on the line; 200 through a
 *    VPN), de is dead since 11-16, pl takes 15 s; CUB's mirror (imagetmdb.<cub_domain>) 0.39 s and imagetmdb.com 0.54 s
 *    for 12 posters at once, both cacheable. So:
 *    - each poster always comes from the same cacheable host — CUB's mirror or imagetmdb.com by a hash of its path, half each: twice the
 *      connections (the WebView opens 6 per host) and the next showing comes from the disk cache;
 *    - Lampa gives a poster's first load 15 s, then asks for it again 2 s after each failure (components/card, up to
 *      4 tries): every new try of the same poster goes to the next working host after the one that failed — the other
 *      cacheable one, byskaz — never the same host twice in a row. A screen of 30–40 posters on a line a torrent fills
 *      ran past the 15 s in the queue (2026-10-25 19:15, 20 «noload» in one millisecond);
 *    - those 15-s timeouts come a screen at a time (also back from the player or the screensaver: the timers ran
 *      while Lampa was frozen), so 8 errors of a host in 10 s only make it be checked with one small poster; it is
 *      set aside for 10 min, its posters going to the next host, only if that check fails — twice in a row: one
 *      stalled connection is not a dead host. Every host is checked at start, when the network comes back and after
 *      a long absence;
 *    - a host set aside comes back only after it answered: when its 10 min are over it is checked again and stays
 *      aside meanwhile (1.4.0 let the time run out — a dead host got half of the new posters back every 10 min).
 *    2026-12-13 (1.7.0) the TV moves between two networks — a Russian line (TMDB itself blocked, foreign hosting cut
 *    after ~16 KB at times) and a VPN with a Polish exit (everything answers) — and Lampa's own mirror moves with it
 *    (core Mirrors: cub.best = Cloudflare, durex.monster = a certificate expired since 2026-01, cubnotrip.top =
 *    Timeweb). No fixed pair is right for both, and a host cut after 16 KB passed the w92 check (4 KB) while failing
 *    every poster. So:
 *    - the hosts are a list in order — CUB's Timeweb mirror (answers from RU, KZ and PL), imagetmdb.com, the mirror
 *      Lampa uses now, nl, pl — and the posters come from the first two that answer;
 *    - the check loads a real w300 poster (38 KB): a host cut on this line fails it and is set aside;
 *    - the hosts set aside are remembered: at the next start they stay aside until their check answers, so the
 *      first screen does not wait 15 s on a host that was cut an hour ago.
 * 2) Heal. Posters loaded again — from every working host in turn, the ones set aside and de/image.tmdb.org last — 3 s after a failure, when
 *    Lampa is visible again, when the network comes back, and every 30 s: the cards that gave up
 *    (`.card__img-broken`: region code + URL), and Lampa's retries still hanging 20 s after the last failure (a retry
 *    has no 15-s timer, it would never fail nor become a stub). At most 3 times a poster; when a host that was set
 *    aside answers again, the posters given up on meanwhile get their tries again.
 */
(function () {
    'use strict';
    if (window.lampa_tv_poster_heal) return;
    window.lampa_tv_poster_heal = '1.7.0';

    // ---- 1) hosts ----
    var https = function (list) { return location.protocol === 'https:' ? list.filter(function (h) { return h.indexOf('http:') !== 0; }) : list; };
    // every host that sends cache headers, in the order they are taken. Which of them answer depends on the network the
    // TV is in (2026-12-13: all but de from the Polish exit; on the Russian line Cloudflare and OVH were cut after 16 KB
    // in October, nl in November), so the check decides, not this list
    function cacheHosts() {
        var cub = (window.Lampa && Lampa.Manifest && Lampa.Manifest.cub_domain) || '';
        var list = ['https://imagetmdb.cubnotrip.top/', 'http://imagetmdb.com/'];
        if (cub && cub !== 'cubnotrip.top') list.push('https://imagetmdb.' + cub + '/'); // the mirror Lampa picked for this network
        return https(list.concat(['http://nl.imagetmdb.com/', 'http://pl.imagetmdb.com/']));
    }
    function cacheable() { // the first two that answer: twice the connections, and a poster keeps its host
        var all = cacheHosts(), live = all.filter(up);
        return (live.length ? live : all).slice(0, 2);
    }
    function backup() { return https(['http://lampa.byskaz.ru/tmdb/img/']); }
    var LAST = ['http://de.imagetmdb.com/', 'https://image.tmdb.org/']; // heal only
    // 38 KB: a line that cuts a host after 16 KB lets a w92 poster (4 KB) through and fails every real one
    var CHECK = 't/p/w300/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg';
    var KEY = 'lampa_tv_poster_down';

    var down = {}, errors = {}, pick = {}, brokenAt = {}, checking = {};
    // the hosts that failed their last check start set aside (their time already over: the check at start asks them)
    try { JSON.parse(localStorage.getItem(KEY) || '[]').forEach(function (h) { down[h] = 1; }); } catch (e) {}
    function remember() { try { localStorage.setItem(KEY, JSON.stringify(Object.keys(down))); } catch (e) {} }
    // a host set aside comes back only after it answered a check: when its 10 min are over it is asked again and stays
    // aside meanwhile. Just letting the time run out sent half of the new posters to a dead host every 10 min, each one
    // waiting out Lampa's 15-s timer before its retry went elsewhere (de.imagetmdb.com, dead since 2026-11-16).
    var up = function (h) {
        if (!down[h]) return true;
        if (down[h] <= Date.now() && !checking[h]) check([h]);
        return !down[h];
    };
    function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
    function chain(p) { // the hosts for one poster in the order its tries go: its cacheable host, the other one, the backups
        var cached = cacheable(), first = cached[hash(p) % cached.length];
        return (first ? [first] : []).concat(cached.filter(function (h) { return h !== first; }), backup());
    }
    function firstUp(list) { return list.filter(up)[0] || list[0]; }
    function after(p, failed) { // the next host after the one that just failed, never the same one again
        var c = chain(p), i = c.indexOf(failed);
        var rest = i < 0 ? c : c.slice(i + 1).concat(c.slice(0, i));
        return firstUp(rest);
    }
    function path(url) { // 't/p/w300//abc.jpg' or a full poster URL → 't/p/w300/abc.jpg'
        var m = /(t\/p\/.*)$/.exec(String(url || ''));
        return m ? m[1].split('?')[0].replace(/\/+/g, '/') : '';
    }

    // one real poster from each host: a host that answers is (back) in, one that fails twice in a row is set aside for
    // 10 min. Twice: a single stalled connection is not a dead host (2026-11-16: ~40 % of connections through the
    // router's tunnel hung), and setting a good host aside sends its posters to the backup without cache headers.
    function check(list) {
        (list || cacheHosts().concat(backup())).forEach(function (host) {
            if (checking[host]) return;
            checking[host] = true;
            var ask = function (again) {
                var im = new Image(), settled = false;
                var settle = function (ok) {
                    if (settled) return;
                    settled = true;
                    clearTimeout(t);
                    if (!ok && again) return ask(false);
                    checking[host] = false;
                    if (ok) {
                        var was = down[host];
                        delete down[host];
                        if (was) retryGivenUp();
                    } else {
                        if (!down[host]) console.log('PosterHeal', 'host does not answer, set aside for 10 min:', host);
                        down[host] = Date.now() + 10 * 60 * 1000;
                    }
                    remember();
                };
                var t = setTimeout(function () { im.src = ''; settle(false); }, 8000);
                im.onload = function () { settle(im.naturalWidth > 0); };
                im.onerror = function () { settle(false); };
                im.src = host + CHECK + '?r=' + Date.now();
            };
            ask(true);
        });
        if (!list) checkedAt = Date.now();
    }
    // a host is back: the posters that used up their 3 tries while the hosts were out (an outage longer than a few
    // minutes left stubs until the screen was rebuilt) get their tries again
    function retryGivenUp() {
        Array.prototype.forEach.call(document.querySelectorAll('.card__img'), function (img) { if (img.__heal) img.__heal = 0; });
        clearTimeout(healSoon);
        healSoon = setTimeout(heal, 2000);
    }
    var checkedAt = 0, healSoon;

    function patchTmdb() {
        if (!window.Lampa || !Lampa.TMDB || !Lampa.TMDB.image) return false;
        if (Lampa.TMDB.image.__posterHosts) return true;
        var image = function (url) {
            var p = String(url).replace(/^\/+/, '').replace(/\/+/g, '/');
            var host = pick[p] && up(pick[p]) ? pick[p] : firstUp(chain(p));
            return host + p;
        };
        image.__posterHosts = true;
        Lampa.TMDB.image = image;
        var broken = Lampa.TMDB.broken;
        Lampa.TMDB.broken = function (url) {
            var src = String(url || ''), p = path(src), now = Date.now();
            var host = cacheHosts().concat(backup()).filter(function (h) { return src.indexOf(h) === 0; })[0];
            if (p) {
                pick[p] = after(p, host); // Lampa's next try of this poster goes to the next host
                brokenAt[p] = now;
            }
            if (host) {
                // Lampa's 15-s timer fails a whole screen at once when the queue, not the host, is slow (back from the player
                // or the screensaver, a torrent filling the line): 8 errors only make the host be checked with one poster
                errors[host] = (errors[host] || []).filter(function (t) { return now - t < 10000; }).concat(now);
                if (errors[host].length >= 8 && up(host)) { errors[host] = []; check([host]); }
            }
            clearTimeout(healSoon);
            healSoon = setTimeout(heal, 3000);
            if (typeof broken === 'function') return broken.apply(this, arguments);
        };
        console.log('PosterHeal', 'ready', window.lampa_tv_poster_heal);
        return true;
    }

    if (!patchTmdb()) {
        var waited = 0;
        var timer = setInterval(function () { if (patchTmdb() || ++waited > 60) clearInterval(timer); }, 500);
    }

    // ---- 2) heal ----
    var busy = false;

    function tryHosts(list, p, i, done) {
        if (i >= list.length) return done(null);
        var probe = new Image();
        var settled = false;
        var once = function (ok) {
            if (settled) return;
            settled = true;
            if (!ok) probe.src = ''; // a hung load must not keep one of the host's 6 connections
            if (ok) done(probe.src); else tryHosts(list, p, i + 1, done);
        };
        setTimeout(function () { once(false); }, 15000);
        probe.onload = function () { once(probe.naturalWidth > 0); };
        probe.onerror = function () { once(false); };
        probe.src = list[i] + p;
    }

    // posters to load again: Lampa's stubs, and Lampa's retries still hanging 20 s after the last failure (only the first load
    // has Lampa's 15-s timer, a stalled retry would never fail nor become a stub). Each at most 3 times.
    function candidates() {
        var out = [], now = Date.now();
        Array.prototype.forEach.call(document.querySelectorAll('.card__img-broken'), function (stub) {
            var img = stub.previousElementSibling, lines = stub.querySelectorAll('div > div');
            var p = path(lines.length ? lines[lines.length - 1].textContent.trim() : '');
            if (img && img.classList.contains('card__img') && p) out.push({ img: img, p: p, stub: stub });
        });
        Array.prototype.forEach.call(document.querySelectorAll('.card__img'), function (img) {
            var p = path(img.getAttribute('src'));
            if (p && brokenAt[p] && now - brokenAt[p] > 20000 && !(img.complete && img.naturalWidth > 0)) out.push({ img: img, p: p });
        });
        return out.filter(function (c) { return (c.img.__heal = (c.img.__heal || 0) + 1) <= 3; });
    }

    function heal() {
        if (busy) return;
        var list = candidates();
        if (!list.length) return;
        busy = true;
        var left = list.length;
        var finish = function () { if (--left === 0) busy = false; };
        list.forEach(function (c) {
            // the hosts in use, then every other one (set aside or not), each once
            var hosts = chain(c.p).concat(cacheHosts(), https(LAST)).filter(function (h, i, a) { return a.indexOf(h) === i; });
            tryHosts(hosts, c.p, 0, function (src) {
                if (src) {
                    c.img.onerror = function () {};
                    c.img.src = src;
                    delete brokenAt[c.p];
                    if (c.stub && c.stub.parentNode) c.stub.parentNode.removeChild(c.stub);
                }
                finish();
            });
        });
    }

    check();
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        if (Date.now() - checkedAt > 10 * 60 * 1000) check(); // back after a long while: the network may differ
        setTimeout(heal, 2000);
    });
    window.addEventListener('online', function () { check(); setTimeout(heal, 2000); });
    setInterval(heal, 30000);
})();
