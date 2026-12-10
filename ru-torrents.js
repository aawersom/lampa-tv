/*
 * Lampa: русские раздачи — owner's TV tweak (Lampa 3.x, internal torrent client).
 * Nothing is hidden: all parsers, all releases. Each release (row) is ranked on its own.
 * 1) The same torrent (same btih) found by both parsers becomes one row with all its trackers
 *    and the announce URLs of both magnets (one swarm: TorrServer asks every tracker for peers).
 * 2) Whatever sort is chosen in «Сортировать», on top of it:
 *      releases of the card's kind of thing first (JacRed's info.types: no anime / TV show for a live-action series),
 *      then Russian releases first, then the rest,
 *      then releases whose year matches the film's year, or one of the years a series ran (wrong ones with a similar title sink);
 *    inside each group the chosen sort stays (default «Популярное»: films by seeders,
 *    series latest season first). Russian = Russian audio in track info, or (no track info and
 *    on a Russian/Ukrainian tracker).
 * 3) A film without its own filter starts unfiltered (Lampa would reuse the last filter chosen for any film).
 * 4) Opening a card already asks the parsers; its «Торренты» list then opens with that answer (one kept, see below).
 * 5) The release last opened for that card is added to TorrServer while the card is open, so pressing it shows its
 *    files at once (see warmUp).
 * 6) The filter menu is worked out here and handed to Lampa in a few stand-in releases — no freeze on a long list (see filterMenu).
 * 7) «Продолжить» on the card of a film/series opened before: plays the release used last at once (quick-start picks the file).
 * 7a) At Lampa start, a series' marks catch up with what MX played (Lampa missed it): episodes MX went past are marked
 *     watched, and the home tile's «last watched» names the episode «Продолжить» plays.
 * 8) Card buttons: «Смотреть» → «Торренты», «Онлайн» button, no subscribe bell.
 * 9) Filter: Качество, then Сезон — in the menu and in the chosen values next to «Фильтр».
 * 10) Episode list: «S01/101 Name.mkv» (season folder, episode ×100) read as S1E1; names without TMDB are clean and alike.
 * 11) A series' releases show their bitrate: size / running time of the episodes they hold (Lampa shows it only for films).
 * 12) Spare parsers jr.maxvol.pro and jac.black, asked from here when the configured one fails, finds nothing or only a few
 *     releases, or is slow; their releases are joined to its own (CUB rewrites the parser settings to jac.red).
 * 13) A pressed release keeps the data TorrServer saved with it (start notes, tor-updater's record) — see keepSaved.
 * Patched: Parser.get callback (merge + rank) and the torrents component's sortWithViewed, which Lampa
 * calls after every sort (components/torrents.js sortResults). Already-opened releases stay pinned on top.
 */
(function () {
    'use strict';
    if (window.lampa_tv_ru_torrents) return;
    window.lampa_tv_ru_torrents = '1.28.0';

    var RANK = 'RuRank';
    var FOREIGN = ['piratebay', 'pirate bay', 'yts', 'knaben', '1337x', 'eztv', 'rarbg', 'torrentgalaxy', 'tgx',
        'nyaa', 'limetorrents', 'torlock', 'kickass', 'magnetdl', 'bitsearch', 'solidtorrents', 'glodls', 'zooqle',
        'btdig', 'torrentdownloads', 'idope', 'extratorrent', 'yourbittorrent', 'bt4g', 'therarbg'];

    function trackers(x) {
        return String(x.Tracker || '').toLowerCase().split(/\s*[,|;]\s*/).filter(Boolean);
    }

    function isForeign(name) {
        for (var i = 0; i < FOREIGN.length; i++) if (name.indexOf(FOREIGN[i]) >= 0) return true;
        return false;
    }

    function foreignOnly(x) {
        var t = trackers(x);
        if (!t.length) return false;
        for (var i = 0; i < t.length; i++) if (!isForeign(t[i])) return false;
        return true;
    }

    // 2 = track info shows Russian audio, 1 = unknown (no track info), 0 = track info says no Russian audio
    function ruAudio(x) {
        var p = x.ffprobe;
        if (!p || !p.length) return 1;
        var audio = p.filter(function (s) { return s && s.codec_type === 'audio'; });
        if (!audio.length) return 1;
        for (var i = 0; i < audio.length; i++) {
            var tags = audio[i].tags || {};
            var lang = String(tags.language || '').toLowerCase();
            var title = String(tags.title || '').toLowerCase();
            if (lang === 'rus' || lang === 'ru' || /рус|дубл|многоголос|одноголос|двухголос|russian/.test(title)) return 2;
        }
        return 0;
    }

    // 2 = title has the film's year (a series: a year it ran), 1 = ±1 year or no year in title, 0 = other years only
    function yearRank(x, year, last) {
        if (!year) return 1;
        var ys = String(x.Title || '').match(/(?:19|20)\d\d/g);
        if (!ys) return 1;
        var best = 0;
        for (var i = 0; i < ys.length; i++) {
            var y = parseInt(ys[i], 10);
            if (y >= year && y <= last) return 2;
            if (y >= year - 1 && y <= last + 1) best = 1;
        }
        return best;
    }

    // 1 = the release may be this card's kind of thing, 0 = JacRed files it as another kind (info.types: the tracker's
    // category). One Russian title often names several things (owner, 2026-11-09: «Игра на выживание» — the 2020 Russian
    // series, the US show Survivor and the anime «No Game No Life»). Animated cards take every kind: trackers file
    // cartoons and anime as plain series and films too (Futurama, Attack on Titan); unknown kind → 1.
    function kin(x, movie, serial) {
        var types = x.info && x.info.types;
        if (!types || !types.length) return 1;
        var g = (movie.genres || []).map(function (a) { return a.id; }).concat(movie.genre_ids || []);
        var has = function (id) { return g.indexOf(id) >= 0; };
        if (has(16)) return 1;
        var ok = serial ? (has(99) ? ['docuserial', 'serial', 'tvshow'] : has(10764) || has(10767) ? ['tvshow', 'serial'] : ['serial'])
            : has(99) ? ['documovie', 'movie'] : ['movie'];
        for (var i = 0; i < types.length; i++) if (ok.indexOf(types[i]) >= 0) return 1;
        return 0;
    }

    // Russian release = Russian audio known, or (audio unknown AND the release is on a Russian/Ukrainian tracker)
    function russian(x) {
        var a = ruAudio(x);
        if (a === 2) return 1;
        if (a === 0) return 0;
        return foreignOnly(x) ? 0 : 1;
    }

    function btih(x) {
        var m = /btih:([a-z0-9]+)/i.exec(String(x.MagnetUri || ''));
        return m ? m[1].toLowerCase() : '';
    }

    function announces(magnet) {
        return (String(magnet || '').match(/[?&]tr=[^&]*/g) || []).map(function (s) { return s.slice(1); });
    }

    // One torrent (same btih) reported by both parsers → one row: union of trackers, the larger
    // seeders/peers (both parsers count the same trackers, so summing would count them twice),
    // track info and «opened» mark from whichever copy has them. Different torrents never merge.
    function mergeSame(list) {
        var seen = {}, out = [];
        list.forEach(function (x) {
            var h = btih(x);
            if (!h) { out.push(x); return; }
            var base = seen[h];
            if (!base) { seen[h] = x; out.push(x); return; }
            // the trackers' own spelling: Lampa's filter menu tells «RuTracker» from «rutracker»
            var names = String(base.Tracker || '').split(/\s*[,|;]\s*/).filter(Boolean), tr = trackers(base);
            String(x.Tracker || '').split(/\s*[,|;]\s*/).filter(Boolean).forEach(function (n) {
                if (tr.indexOf(n.toLowerCase()) < 0) { tr.push(n.toLowerCase()); names.push(n); }
            });
            base.Tracker = names.join(', ');
            // one swarm: TorrServer gets the announce URLs of both copies (more trackers → more peers found)
            var ann = announces(base.MagnetUri);
            announces(x.MagnetUri).forEach(function (a) {
                if (ann.indexOf(a) < 0) { ann.push(a); base.MagnetUri += '&' + a; }
            });
            base.Seeders = Math.max(parseInt(base.Seeders, 10) || 0, parseInt(x.Seeders, 10) || 0);
            base.Peers = Math.max(parseInt(base.Peers, 10) || 0, parseInt(x.Peers, 10) || 0);
            if ((!base.ffprobe || !base.ffprobe.length) && x.ffprobe && x.ffprobe.length) base.ffprobe = x.ffprobe;
            if (x.viewed) base.viewed = true;
        });
        return out;
    }

    function process(json, params) {
        if (!json || !json.Results || !json.Results.length) return;
        json.Results = mergeSame(json.Results);
        var movie = (params && params.movie) || {};
        var year = parseInt(String(movie.release_date || movie.first_air_date || '').slice(0, 4), 10) || 0;
        var serial = !!(movie.number_of_seasons || movie.original_name);
        // a series' years: from its start to its end (still running or not known → this year)
        var last = !serial ? year : !movie.in_production && parseInt(String(movie.last_air_date || '').slice(0, 4), 10) || new Date().getFullYear();
        json.Results.forEach(function (x) { x[RANK] = kin(x, movie, serial) * 9 + russian(x) * 3 + yearRank(x, year, last); });
    }

    // 4) Prefetch. One answer is kept: the last opened card's, until it is used, the card is closed or 5 minutes pass
    //    (viewed marks inside it stay fresh). Opening another card replaces it.
    var PREFETCH_TTL = 5 * 60 * 1000;
    var prefetched = null;

    function searchKey(params) { return params && params.movie ? params.movie.id + '|' + params.search : ''; }

    function finish(p) { p.done = true; p.waiters.splice(0).forEach(function (f) { f(); }); }

    // the same search string the card's «Торренты» button builds (components/full start.js, setting parse_lang)
    function buttonSearch(card) {
        var year = ((card.first_air_date || card.release_date || '0000') + '').slice(0, 4);
        var t = card.title, o = card.original_title;
        return {
            df: o, df_year: o + ' ' + year, df_lg: o + ' ' + t, df_lg_year: o + ' ' + t + ' ' + year,
            lg: t, lg_year: t + ' ' + year, lg_df: t + ' ' + o, lg_df_year: t + ' ' + o + ' ' + year
        }[Lampa.Storage.field('parse_lang')] || o || t;
    }

    // 5) Warm-up. Pressing a release makes Lampa add its magnet to TorrServer and ask for the file list every 2 s; for a
    //    magnet TorrServer first has to fetch the torrent's description from peers — Game of Thrones 1-8 (243 GB):
    //    8–11 s, the episode list came 12.2 s after the press (TV, 2026-10-18). The release opened before for this card
    //    (Lampa marks it: Storage torrents_view keeps Utils.hash(Title), results carry `viewed`) is added the same way as
    //    soon as the card's parser answer is in, and kept alive with a status request every 15 s (TorrServer drops a
    //    torrent nobody reads after 30 s) until the card closes, another release is pressed, the player starts or
    //    WARM_MAX passes. With «Сохранять в базу» on, TorrServer keeps the description and a warm-up takes 2–3 s.
    //    «Opened before» = the card's release TorrServer opened last — the one «Продолжить» opens (see 7); a card with
    //    nothing in TorrServer: the release whose files were opened last (record of 7) among the parser's answer, else the
    //    one Lampa marked last (torrents_view: order of the FIRST press, so going back to an older release isn't seen there).
    var WARM_MAX = 20 * 60 * 1000;
    var warm = null;

    function stopWarm() {
        if (warm) { clearInterval(warm.timer); warm = null; }
    }

    function warmUp(card, json) {
        stopWarm();
        var server = Lampa.Torserver && Lampa.Torserver.url && Lampa.Torserver.url();
        if (!server || !json || !json.Results) return;
        var w = warm = { id: card.id, title: '', hash: '', started: Date.now() };
        var net = new Lampa.Reguest(); // own request object: Lampa.Torserver's calls clear each other
        net.timeout(15000);
        var send = function (body, ok) { net.silent(server + '/torrents', ok || function () {}, function () {}, JSON.stringify(body)); };
        var keep = function () {
            w.timer = setInterval(function () {
                if (warm !== w || Date.now() - w.started > WARM_MAX) return stopWarm();
                if (w.hash) send({ action: 'get', hash: w.hash });
            }, 15000);
        };
        // the card has releases in TorrServer: the one «Продолжить» opens (7) — warming another would make it the newest
        continueRelease(card, function (hash, t) {
            if (warm !== w) return;
            w.hash = hash;
            w.title = String(t.title || '').replace(/^\[LAMPA\]\s*/, '');
            send({ action: 'get', hash: hash });
            keep();
        }, function (failed) {
            // TorrServer's list did not answer: the card may well have a release there, and an add over a resting one replaces
            // its saved data (see 13) — no warm-up then
            if (warm !== w || failed) return stopWarm();
            var last = lastOpened(card), view = Lampa.Storage.get('torrents_view', '[]') || [];
            var best = null, pos = -1;
            json.Results.forEach(function (r) {
                if (!(r.MagnetUri || r.Link)) return;
                var i = last && btih(r) === last ? Infinity : r.viewed ? view.indexOf(r.hash) : -1;
                if (i > pos) { pos = i; best = r; }
            });
            if (!best) return stopWarm();
            w.title = best.Title;
            // the body Lampa sends when the release is pressed (core Torserver.hash), so TorrServer keeps one and the same entry
            send({
                action: 'add', link: best.MagnetUri || best.Link, title: '[LAMPA] ' + (best.title || best.Title), poster: card.img || '',
                data: JSON.stringify({ lampa: true, movie: Lampa.Utils.clearCard ? Lampa.Utils.clearCard(card) : card }),
                save_to_db: Lampa.Storage.get('torrserver_savedb', 'false'), category: card.name ? 'tv' : 'movie'
            }, function (j) { if (j && j.hash) w.hash = j.hash; });
            keep();
        });
    }

    // 7) «Продолжить». The release whose files were opened last for a card — by any path: a release pressed in
    //    «Торренты», «Мои торренты», this button — is remembered (torrent hash per card, the last 300 cards). A card with a
    //    release of its own in TorrServer (data.movie; kept across restarts with «Сохранять в базу») gets «Продолжить» next
    //    to «Смотреть»: the release TorrServer opened last for it, opened the way «Мои торренты» opens it, and
    //    marked to play at once: quick-start starts the episode to watch, or the film's file played last (also remembered).
    var LAST_KEY = 'lampa_tv_last_release', LAST_MAX = 300;
    var CONTINUE_ICON = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 4.5v15L15 12z" fill="currentColor"/><rect x="16.5" y="4.5" width="3.5" height="15" rx="1" fill="currentColor"/></svg>';

    function cardKey(card) { return (card.name ? 'tv:' : 'movie:') + card.id; }

    // { hash, file }: the release and the file of it played last (1.11.0 kept the bare hash)
    function lastRecord(card) {
        var r = (Lampa.Storage.get(LAST_KEY, '{}') || {})[cardKey(card)];
        return typeof r === 'string' ? { hash: r } : r || {};
    }

    function lastOpened(card) { return lastRecord(card).hash || ''; }

    // file + at: the file played last and when it was started (a list only shown keeps both)
    function rememberOpened(card, hash, file) {
        var all = Lampa.Storage.get(LAST_KEY, '{}') || {}, key = cardKey(card), was = lastRecord(card), at = Date.now();
        if (file === undefined && was.hash === hash) { file = was.file; at = was.at; } // the list shown again: the played file stays
        if (was.hash === hash && was.file === file && was.at === at && Object.keys(all).pop() === key) return;
        delete all[key];
        all[key] = { hash: hash, file: file, at: at }; // keys keep insertion order: the oldest go first when the list is full
        var keys = Object.keys(all);
        keys.slice(0, Math.max(0, keys.length - LAST_MAX)).forEach(function (k) { delete all[k]; });
        Lampa.Storage.set(LAST_KEY, all);
    }

    // The release to continue = the card's release TorrServer opened last (its `timestamp` moves whenever a list of it is
    // opened or a file of it played — by any path). Not the record above: it lives in Lampa's localStorage and was found
    // pointing elsewhere, and the warm-up (5) took a release by it and by Lampa's marks of FIRST presses — adding that one
    // to TorrServer made it the newest there a second before this button asked (TV 2026-10-28 20:27: the card opened, the
    // warm-up added an old .avi release, «Продолжить» played its S2E1 instead of the BD release watched the night before).
    // The warm-up now warms this very release; the record only says which file of it was started last, and when.
    // 1.19.0 (owner, 2026-11-04: «часто ошибается»): TorrServer's `timestamp` also moves when a list is only LOOKED at, so a
    // peek at another release made it «the last». Now every start of a file from Lampa is written into that release's
    // own data in TorrServer (PLAY_KEY: the file, when, and the release's episodes in list order) — it outlives Lampa's
    // storage — and the release to continue is the one started last. No start noted for any release of the card (older
    // releases) → TorrServer's newest, as before.
    var PLAY_KEY = 'lampa_tv_play';
    function torrentData(t) {
        try { return (typeof t.data === 'string' ? JSON.parse(t.data || '{}') : t.data) || {}; } catch (err) { return {}; }
    }
    function lastStart(t, local) { // { file, at, eps } of the latest start of this release that is known
        var rec = torrentData(t)[PLAY_KEY] || {}, hash = String(t.hash).toLowerCase();
        if (local && local.hash === hash && (local.at || 0) > (rec.at || 0)) return { file: local.file, at: local.at, eps: rec.eps };
        return rec;
    }
    // only the starts noted in TorrServer pick the release: the localStorage record alone was once found pointing to a
    // release not watched (TV 2026-10-28) — it only tells the file of that same release
    // A release tor-updater replaced (torrent_follow.superseded_by) stays until its cleanup with the same start record as the
    // one that replaced it (copied over): on equal times the live one wins, then the newer.
    function pickRelease(list, card) {
        var started = null, newest = null;
        var rank = function (t) { var f = torrentData(t).torrent_follow; return [(torrentData(t)[PLAY_KEY] || {}).at || 0, f && f.superseded_by ? 0 : 1, t.timestamp || 0]; };
        var later = function (a, b) { var x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
        (Array.isArray(list) ? list : []).forEach(function (t) {
            var d = torrentData(t), m = d.movie, at = (d[PLAY_KEY] || {}).at || 0;
            if (!m || m.id != card.id || !!m.name !== !!card.name) return;
            if (!newest || t.timestamp > newest.timestamp) newest = t;
            if (at && (!started || later(t, started) > 0)) started = t;
        });
        return started || newest;
    }
    // TorrServer's process can die (Android takes its memory) while its app lives on and does not restart it. The viewer
    // is told what to do; the line in the log tells later why a start or «Продолжить» went wrong.
    function serverSilent(what) {
        console.log('RuTorrents', 'TorrServer does not answer:', what);
        if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show('TorrServer не отвечает. Откройте приложение TorrServe и вернитесь в Lampa.');
    }
    function continueRelease(card, done, none) {
        var url = Lampa.Torserver && Lampa.Torserver.url && Lampa.Torserver.url();
        if (!url || !card || !card.id) return none && none();
        var net = new Lampa.Reguest();
        net.timeout(5000);
        net.silent(url.replace(/\/$/, '') + '/torrents', function (list) {
            var local = lastRecord(card), t = pickRelease(list, card);
            if (t) done(String(t.hash).toLowerCase(), t, lastStart(t, local));
            else if (none) none();
        }, function () { if (none) none(true); }, JSON.stringify({ action: 'list' }));
    }
    // a file of a release started from Lampa → its start goes into the release's data in TorrServer (merged: Lampa keeps
    // the card there, tor-updater its follow record)
    function notePlay(hash, file, playlist) {
        var url = Lampa.Torserver && Lampa.Torserver.url && Lampa.Torserver.url();
        if (!url) return;
        var base = url.replace(/\/$/, ''), net = new Lampa.Reguest();
        net.timeout(5000);
        net.silent(base + '/torrents', function (list) {
            var t = (Array.isArray(list) ? list : []).filter(function (x) { return String(x.hash).toLowerCase() === hash; })[0];
            if (!t) return console.log('RuTorrents', 'start not noted: the release is not in TorrServer', hash.slice(0, 8), 'file', file);
            var data = torrentData(t);
            data[PLAY_KEY] = { file: file, at: Date.now(), eps: (playlist || []).filter(function (p) { return p && p.episode; }).map(function (p) { return [p.id, p.season, p.episode]; }) };
            net.silent(base + '/torrents', function () {}, function () { console.log('RuTorrents', 'start not noted: TorrServer refused the write', hash.slice(0, 8), 'file', file); }, JSON.stringify({ action: 'set', hash: t.hash, title: t.title || '', poster: t.poster || '', category: t.category || '', data: JSON.stringify(data) }), { dataType: 'text' });
        }, function () { console.log('RuTorrents', 'start not noted: TorrServer does not answer', hash.slice(0, 8), 'file', file); }, JSON.stringify({ action: 'list' }));
    }

    // files TorrServer streamed of a release since its last start from Lampa (the list is reset at every start)
    function streamed(hash, done) {
        var net = new Lampa.Reguest();
        net.timeout(3000);
        net.silent(Lampa.Torserver.url().replace(/\/$/, '') + '/viewed', function (list) {
            done((Array.isArray(list) ? list : []).map(function (v) { return v.file_index; }));
        }, function () { done([]); }, JSON.stringify({ action: 'list', hash: hash }));
    }
    // «S2E5» — the episode «Продолжить» plays: quick-start's own choice (window.lampa_tv_pick_episode) over the release's
    // episodes noted at its last start; '' when not known. No time: the place inside the file is MX's own (quick-start 7).
    function continueLabel(card, rec, opened) {
        var pick = window.lampa_tv_pick_episode;
        if (!pick || !card.name || !rec || !rec.at || !rec.eps || !rec.eps.length) return '';
        var el = (pick(episodeRows(card, rec), { file: rec.file, at: rec.at, opened: opened || [] }).target || {}).element;
        return el ? 'S' + el.season + 'E' + el.episode : '';
    }
    // the release's episodes noted at its last start, in list order, with Lampa's marks (under the card's key, as the core's list)
    function episodeRows(card, rec) {
        var title = card.original_title || card.original_name;
        return rec.eps.map(function (x) {
            var h = Lampa.Utils.hash([x[1], x[1] > 10 ? ':' : '', x[2], title].join(''));
            return { element: { id: x[0], season: x[1], episode: x[2], timeline: Lampa.Timeline.view(h, Lampa.Timeline.link ? Lampa.Timeline.link(card, x[1], x[2]) : null) } };
        });
    }

    // 7a) Lampa's own record of a series catches up with what MX played. Lampa learns a position only when MX is left with
    //     «Назад» while Lampa lives: Android drops Lampa during a long MX session, TV off, the screensaver — its marks
    //     stop (TV 2026-11-08: marks on S6E1, MX had played S6E1→S6E5), and the home tile «Продолжить просмотр» said
    //     «1 - Эпизод 1» — for a series whose LAST season has no marks the core shows the online «last watched» record
    //     (online_watched_last, card_watched), here an old online watch. At Lampa start, from TorrServer's facts about the
    //     card's release started last (its start record and the files streamed since):
    //      · the episodes MX went past are marked watched, as the core's «Отметить просмотренным» does — only streamed ones,
    //        only when Lampa heard nothing of them since that start, a finished one never again;
    //      · the «last watched» record names the episode «Продолжить» plays; the online source's own fields (voice) stay,
    //        and an online watch after that session is not overwritten (the record keeps which session it came from).
    var LAST_WATCHED = 'online_watched_last';
    function catchUp() {
        var url = Lampa.Torserver && Lampa.Torserver.url && Lampa.Torserver.url();
        if (!window.lampa_tv_pick_episode || !url) return;
        var net = new Lampa.Reguest();
        net.timeout(5000);
        net.silent(url.replace(/\/$/, '') + '/torrents', function (list) {
            (Array.isArray(list) ? list : []).forEach(function (t) {
                var card = torrentData(t).movie, rec = lastStart(t);
                if (!card || !rec.at || !rec.eps || !rec.eps.length || pickRelease(list, card) !== t) return;
                streamed(String(t.hash).toLowerCase(), function (opened) {
                    try { catchUpCard(card, rec, opened); } catch (err) { console.log('RuTorrents', 'catch-up error', err && err.message); }
                });
            });
        }, function () {}, JSON.stringify({ action: 'list' }));
    }
    function catchUpCard(card, rec, opened) {
        var rows = episodeRows(card, rec), target = window.lampa_tv_pick_episode(rows, { file: rec.file, at: rec.at, opened: opened }).target;
        if (!target) return;
        // «went past» = from the started episode up to the target. A streamed episode BEFORE the start (looked into, or
        // stepped back to in MX) was not passed: it stays as Lampa has it.
        var played = opened.concat([rec.file]), passed = [], from = 0;
        rows.forEach(function (r, i) { if (r.element.id === rec.file) from = i; });
        rows.slice(from, rows.indexOf(target)).forEach(function (r) {
            var v = r.element.timeline;
            if (played.indexOf(r.element.id) < 0 || (v.percent || 0) >= 90 || (v.updated || 0) >= rec.at) return;
            v.percent = 100;
            v.time = v.duration;
            Lampa.Timeline.update(v);
            passed.push('S' + r.element.season + 'E' + r.element.episode);
        });
        var all = Lampa.Storage.get(LAST_WATCHED, '{}') || {}, key = Lampa.Utils.hash(card.original_title || card.original_name);
        var last = all[key] || {}, el = target.element, moved = last.lampa_tv_at !== rec.at || last.lampa_tv_file !== el.id;
        if (moved) {
            last.season = el.season; last.episode = el.episode; last.lampa_tv_at = rec.at; last.lampa_tv_file = el.id;
            all[key] = last;
            Lampa.Storage.set(LAST_WATCHED, all);
        }
        if (passed.length || moved) console.log('RuTorrents', 'caught up', card.id, 'S' + el.season + 'E' + el.episode, passed.length ? 'watched ' + passed.join(',') : '', '(started file ' + rec.file + ', streamed ' + opened.join(',') + ')');
    }

    function addContinue(e) {
        if (e.type !== 'complite' || !e.data || !e.data.movie || !e.object || !e.object.activity) return;
        var card = e.data.movie, render = e.object.activity.render();
        continueRelease(card, function (hash, t0, rec0) {
            var play = render.find('.button--play');
            if (!play.length || render.find('.button--continue').length) return;
            var btn = $('<div class="full-start__button selector button--continue">' + CONTINUE_ICON + '<span>Продолжить</span></div>');
            // the button says what it plays: «Продолжить · S2E5» — the same choice the list makes; worked out again
            // when the button gets the focus (back from MX the card is the same, the episode is not)
            var relabel = function (h, rec) {
                streamed(h, function (opened) {
                    var label = continueLabel(card, rec, opened);
                    btn.find('span').text(label ? 'Продолжить · ' + label : 'Продолжить');
                });
            };
            relabel(hash, rec0);
            btn.on('hover:focus', function () { continueRelease(card, function (h, t, rec) { relabel(h, rec); }); });
            var busy = 0;
            btn.on('hover:enter', function () {
                // the release opens after two TorrServer answers; a second OK meanwhile opened it twice, and the core's file
                // polling of the first open was left running (it rebuilt the list and started the episode again every 2 s)
                if (busy && Date.now() - busy < 10000) return;
                busy = Date.now();
                // the mark travels with this very open (Lampa hands this object to the file list) and never gets saved;
                // file/at = the file started last from Lampa and when; `opened` = files TorrServer streamed since then.
                // Lampa learns a position only when MX is left with «Назад» — a session ended by switching the TV off /
                // «Домой» / the screensaver leaves no marks (owner 2026-10-23: marks stopped at S2E4, MX was on S2E6)
                // The release is chosen again now: a release started since the card was built is the one.
                var movie = Object.assign({}, card), sent = false;
                var start = function (h, t, rec) {
                    rec = rec || {};
                    streamed(h, function (opened) {
                        if (sent) return;
                        sent = true;
                        console.log('RuTorrents', 'continue', card.id, h.slice(0, 8), rec.at ? 'file ' + rec.file + ' started ' + new Date(rec.at).toISOString() : 'no start known', 'streamed', opened.join(','));
                        Object.defineProperty(movie, 'lampa_tv_play', { value: { file: rec.at ? rec.file : undefined, at: rec.at || undefined, opened: opened } });
                        Lampa.Torrent.open(h, movie);
                        busy = 0; // the core's loading screen has the remote now
                    });
                };
                // TorrServer silent at the press: opening would only show the core's loader for 90 s and «timeout»
                continueRelease(card, start, function (silent) {
                    if (!silent) return start(hash, t0, rec0);
                    busy = 0;
                    serverSilent('«Продолжить» ' + card.id);
                });
            });
            play.after(btn);
            // the card's buttons are collected when it gets the focus; this one comes later
            if (Lampa.Controller.enabled().name === 'full_start') Lampa.Controller.collectionAppend(btn);
        });
    }

    // 8) Card buttons (owner, 2026-10-23). «Смотреть» opens «Торренты» at once instead of Lampa's «Источник» menu; the
    //    online sources keep a button of their own («Онлайн», next to «Смотреть»/«Продолжить»), since Lampa keeps the
    //    source buttons in a hidden container reachable only through that menu. The «Подписаться» bell goes: it is
    //    CUB Premium («Нет подписки» from cub) and only looked usable; new episodes come from «Непросмотренные серии».
    function cardButtons(e) {
        if (e.type !== 'complite' || !e.object || !e.object.activity) return;
        var render = e.object.activity.render();
        render.find('.button--subscribe').remove();
        var tries = 0;
        (function online() { // online_mod adds its button after the card is built
            var src = render.find('.buttons--container .view--online_mod').first();
            if (!src.length) { if (++tries < 15) setTimeout(online, 400); return; }
            if (render.find('.button--online-copy').length) return;
            var btn = $('<div class="full-start__button selector button--online-copy"></div>');
            btn.append(src.find('svg').first().clone()).append($('<span></span>').text(src.text().trim() || 'Онлайн'));
            btn.on('hover:enter', function () { src.trigger('hover:enter'); });
            var after = render.find('.button--continue');
            (after.length ? after : render.find('.button--play')).after(btn);
            if (Lampa.Controller.enabled().name === 'full_start') Lampa.Controller.collectionAppend(btn);
        })();
    }

    var showSelect = Lampa.Select.show;
    Lampa.Select.show = function (params) {
        try {
            var torrents = params && params.title === Lampa.Lang.translate('settings_rest_source') && (params.items || []).filter(function (it) {
                return it.btn && it.btn.hasClass && it.btn.hasClass('view--torrent');
            })[0];
            // through the menu's own onSelect: it hands the button the watch context (the season of an episode's «Смотреть»)
            if (torrents) return params.onSelect ? params.onSelect(torrents) : torrents.btn.trigger('hover:enter');
            filterOrder(params && params.items);
        } catch (err) { console.log('RuTorrents', 'play menu', err && err.message); }
        return showSelect.apply(this, arguments);
    };

    // 9) Filter order (owner, 2026-10-26: «сначала качество, потом сезон»). Lampa's «Торренты» filter menu goes Качество,
    //    HDR, Dolby Vision, Субтитры, Перевод, Язык, Сезон…, and the chosen values next to «Фильтр» follow the order they
    //    were picked in, cut at 25 characters (Filter.chosen) — «Сезон:2, Качество:1080p» hid the quality. Both now go
    //    Качество, Сезон, then the rest in Lampa's order.
    var FILTER_ORDER = ['quality', 'season', 'hdr', 'dv', 'sub', 'voice', 'lang', 'tracker', 'year', '_3d'];
    function filterOrder(items) { // the menu: Lampa's items carry `stype`; the season one moves right after quality
        if (!Array.isArray(items)) return;
        var q = -1, s = -1;
        items.forEach(function (it, i) { if (it && it.stype === 'quality') q = i; if (it && it.stype === 'season') s = i; });
        if (q < 0 || s < 0 || s === q + 1) return;
        var season = items.splice(s, 1)[0];
        items.splice((q < s ? q : q - 1) + 1, 0, season);
    }
    function orderedFilter(need) { // the chosen values: Lampa lists them in key order
        var out = {};
        FILTER_ORDER.forEach(function (k) { if (k in need) out[k] = need[k]; });
        Object.keys(need).forEach(function (k) { if (!(k in out)) out[k] = need[k]; });
        return out;
    }

    // 10) Episode list (owner, 2026-10-26: «списки серий понятными названиями, однотипными для всех трекеров»). Lampa reads
    //     the season/episode from the file name (core EpisodeParser) and, when TMDB has that episode, shows its name; else
    //     the raw path. Two fixes:
    //  a) «Во все тяжкие» BD: «S01/101 Pilot -- Пилот.mkv» — season in the folder, episode as season×100+episode. Lampa
    //     took episode 101: no TMDB name, wrong number. When every video file of a season folder is S01..S99 that way,
    //     the episode is the last two digits. Watch marks Lampa kept under the old number move to the new one (with
    //     their own time: «Продолжить» picks the episode by the newest mark).
    //  b) No TMDB name: instead of the path, a clean name from the file (in Russian if the file has it) or «Серия N»;
    //     other files (extras) — the file name without folders, dots and release tags.
    function folderSeason(folder) {
        var m = /\bs(\d{1,2})\b|season\s*(\d{1,2})|сезон\s*(\d{1,2})|(\d{1,2})\s*(?:season|сезон)/i.exec(String(folder || '').replace(/_/g, ' '));
        return m ? parseInt(m[1] || m[2] || m[3] || m[4], 10) : 0;
    }
    function leading(name) { var m = /^(\d{3,4})\b/.exec(String(name || '').replace(/_/g, ' ').trim()); return m ? parseInt(m[1], 10) : 0; }
    function packedEpisode(path, files) { // 'Show/S01/101 Pilot.mkv' → 1 when all video files of S01 are 101..199
        var parts = String(path || '').split('/'), name = parts.pop(), folder = parts.join('/'), season = folderSeason(parts[parts.length - 1]);
        var n = leading(name);
        if (!season || !n || Math.floor(n / 100) !== season || n % 100 < 1) return 0;
        var sibs = (files || []).filter(function (f) {
            var p = String(f.path || '').split('/');
            p.pop();
            return p.join('/') === folder && /\.(mkv|mp4|avi|m4v|ts|m2ts|mov|wmv|webm)$/i.test(f.path || '');
        });
        var ok = sibs.length > 0 && sibs.every(function (f) {
            var k = leading(String(f.path).split('/').pop());
            return Math.floor(k / 100) === season && k % 100 >= 1;
        });
        return ok ? n % 100 : 0;
    }
    var TAGS = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?\+?|dv|sdr|web-?dl|web-?rip|webrip|bdrip|bd-?remux|remux|blu-?ray|bluray|hdtv|hdrip|dvdrip|x26[45]|h\.?26[45]|hevc|avc|aac|ac-?3|e-?ac-?3|dd\+?p?\s?[0-9.]*|dts(-hd)?|truehd|atmos|amzn|nf|hmax|atvp|dsnp|kp|ivi|okko|rus|eng|ukr|sub|subs|proper|repack|lostfilm|newstudio|hdrezka|coldfilm|kerob|alexfilm|baibako)\b.*$/i;
    function cleanName(path, episode) {
        var base = String(path || '').split('/').pop().replace(/\.[a-z0-9]{2,4}$/i, '');
        if (base.indexOf(' ') < 0 && /[._]/.test(base)) base = base.replace(/[._]+/g, ' ');
        base = base.replace(/_/g, ' ');
        var halves = base.split(/\s*--\s*|\s+[—|]\s+/); // «Pilot -- Пилот», «Nothin'-- Блеф»
        if (halves.length > 1) base = halves.filter(function (h) { return /[а-яё]/i.test(h); })[0] || halves[halves.length - 1];
        base = base.replace(/^.*?\bs\d{1,2}\s?e\d{1,3}\b/i, '').replace(/^.*?\b\d{1,2}x\d{1,3}\b/i, '');
        // a leading number is the episode's only in an episode's name («1917.2019.BDRip» is a film)
        if (episode) base = base.replace(/^\s*(?:серия|episode|ep\.?|e)?\s*\d{1,4}\s*(?:серия)?[\s.:)\-–—]*/i, '');
        base = base.replace(TAGS, '')
            .replace(/[\[\](){}]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—.:]+|[\s\-–—.:]+$/g, '');
        if (episode) return /[а-яё]/i.test(base) ? base : 'Серия ' + episode;
        return base || String(path || '').split('/').pop();
    }

    // 11) Bitrate of a series' release (owner, 2026-11-01: «пропала скорость, которая требуется для воспроизведения»).
    //     Lampa shows it only when the card has `runtime`; TMDB gives that to films, not to series, and Lampa would divide
    //     a whole pack by one episode anyway. Here: release size / running time of the episodes the release holds — by the
    //     title, the times from TMDB's seasons (the requests the file list makes too, cached). Not known → no line. The
    //     card stays without `runtime`: the file list would take it for every episode's duration.
    function releaseEpisodes(title) { // how many episodes the title says the release holds, 0 = it does not say
        var t = String(title || ''), m;
        if ((m = /s\d{1,2}\s?e(\d{1,3})\s*[-–]\s*e?(\d{1,3})/i.exec(t) || /\d{1,2}x(\d{1,3})\s*[-–]\s*(\d{1,3})/i.exec(t) ||
            /(?:сери[яйи]|эпизод\w*|episodes?)\s*:?\s*(\d{1,4})\s*[-–]\s*(\d{1,4})/i.exec(t) ||
            /(\d{1,4})\s*[-–]\s*(\d{1,4})\s*(?:сери|эпизод|episode|из\s*\d)/i.exec(t))) return Math.max(0, parseInt(m[2], 10) - parseInt(m[1], 10) + 1);
        if ((m = /(\d{1,4})\s*[-–]\s*из\s*(\d{1,4})/i.exec(t))) return parseInt(m[2], 10); // «[1- из 10]»
        if ((m = /[\[(]\s*(\d{1,4})\s*из\s*\d/i.exec(t))) return parseInt(m[1], 10); // «[12 из 12]»
        return /s\d{1,2}\s?e\d{1,3}|\b\d{1,2}x\d{1,3}\b|\b\d{1,4}\s*(?:серия|эпизод)|(?:серия|эпизод|episode)\s*\d/i.test(t) ? 1 : 0;
    }
    function releaseMinutes(title, seasons, data) { // seasons: Lampa's reading of the title; data: Api.seasons' answer
        var known = [], whole = true;
        (seasons || []).forEach(function (s) {
            var eps = data && data[s] && data[s].episodes;
            if (!eps) whole = false;
            (eps || []).forEach(function (e) { if (e.runtime > 0) known.push(e.runtime); });
        });
        if (!whole || !known.length) return 0;
        var sum = known.reduce(function (a, b) { return a + b; }, 0), n = releaseEpisodes(title);
        if (n) return n * sum / known.length;
        // no season in the title: Lampa assumes the first — a whole-series pack would look like one huge season
        return /сезон|season|\bs\d{1,2}\b/i.test(title) ? sum : 0;
    }
    var BITRATE_MAX = 150; // Mbit/s: above any real video — the title was misread
    var seasonTimes = {};
    function withSeasonTimes(movie, done) {
        var s = seasonTimes;
        if (s.id === movie.id && s.data) return done(s.data);
        if (s.id === movie.id && Date.now() - s.at < 30000) return s.wait.push(done);
        var list = [];
        for (var i = 1; i <= movie.number_of_seasons; i++) list.push(i);
        s = seasonTimes = { id: movie.id, at: Date.now(), wait: [done], data: null };
        Lampa.Api.seasons(movie, list, function (data) {
            s.data = data;
            s.wait.splice(0).forEach(function (f) { f(data); });
        });
    }
    function addBitrate(e) {
        if (e.type !== 'render' || !e.element || !e.item) return;
        var movie = (Lampa.Activity.active() || {}).movie, el = e.element, item = e.item;
        if (!movie || !movie.number_of_seasons || movie.runtime || !el.general || !el.Size) return;
        try {
            withSeasonTimes(movie, function (data) {
                var minutes = releaseMinutes(el.Title, el.general.seasons, data);
                var rate = minutes ? Lampa.Utils.calcBitrate(el.Size, minutes) : 0;
                if (!rate || rate > BITRATE_MAX || item.find('.bitrate').length) return;
                item.find('.torrent-item__seeds').before('<div class="torrent-item__bitrate bitrate">' + Lampa.Lang.translate('torrent_item_bitrate') +
                    ': <span>' + rate + ' ' + Lampa.Lang.translate('torrent_item_mb') + '</span></div>');
            });
        } catch (err) { console.log('RuTorrents', 'bitrate', err && err.message); }
    }

    var torserver = Lampa.Torserver;
    if (torserver && typeof torserver.parse === 'function' && !torserver.parse.__ruTorrents) {
        var parseFile = torserver.parse;
        torserver.parse = function (data) {
            var res = parseFile.apply(this, arguments);
            try {
                var ep = data && !data.is_file ? packedEpisode(data.path, data.files) : 0;
                if (ep && res.episode !== ep) {
                    var old = res.hash;
                    res.episode = ep;
                    if (res.by_title) {
                        res.hash_string = [res.season, res.season > 10 ? ':' : '', res.episode, data.movie.original_title].join('');
                        res.hash = Lampa.Utils.hash(res.hash_string);
                        // moved when the old mark is newer than the new number's (a «Сбросить тайм-код» there is newer and
                        // stays), or the new number has none at all; under Lampa's card key, so the card's episode list sees it
                        var was = Lampa.Timeline.view(old) || {}, now = Lampa.Timeline.view(res.hash) || {};
                        if (was.percent > 0 && ((was.updated || 0) > (now.updated || 0) || (!now.updated && !now.percent))) {
                            Lampa.Timeline.update(Object.assign({ hash: res.hash, percent: was.percent, time: was.time, duration: was.duration,
                                profile: was.profile, updated: was.updated, received: true }, Lampa.Timeline.link(data.movie, res.season, res.episode) || {}));
                        }
                    }
                }
            } catch (err) { console.log('RuTorrents', 'episode parse', err && err.message); }
            return res;
        };
        torserver.parse.__ruTorrents = true;
    }

    // 13) A release pressed in «Торренты» is added to TorrServer by the core (Torserver.hash / add: action 'add' with the
    //     data {lampa, movie}). A torrent nobody read for 30 s is no longer active there, and TorrServer gives it the data
    //     sent instead of the data saved with it, then saves that (MatriX.146 AddTorrent: `if torr.Data == "" { torr.Data =
    //     data }`): every such press dropped the starts noted there (7) and tor-updater's record — a look at the release
    //     watched last made «Продолжить» go by an older one. The data sent is now the saved data with Lampa's on top.
    //     A link with no btih in it (a .torrent file) is added as it is: its hash is known only after the add.
    //     «Назад» on Lampa's loading screen meanwhile (core close: Torserver.clear()) drops the add, as it dropped Lampa's own.
    var clears = 0;
    function keepSaved(add) {
        var wrapped = function (object, success, fail) {
            var self = this, args = arguments, url = torserver.url && torserver.url();
            var hash = btih({ MagnetUri: object && object.link });
            if (!url || !hash || !object.data) return add.apply(self, args);
            var net = new Lampa.Reguest(), sent = false, gen = clears;
            var go = function (saved) {
                if (sent) return;
                sent = true;
                if (clears !== gen) return;
                if (saved) object.data = Object.assign({}, saved, object.data);
                add.apply(self, args);
            };
            net.timeout(3000);
            net.silent(url.replace(/\/$/, '') + '/torrents', function (list) {
                var t = (Array.isArray(list) ? list : []).filter(function (x) { return String(x.hash).toLowerCase() === hash; })[0];
                go(t ? torrentData(t) : null);
            }, function () { go(null); }, JSON.stringify({ action: 'list' }));
        };
        wrapped.__ruTorrents = true;
        return wrapped;
    }
    if (torserver) ['hash', 'add'].forEach(function (name) {
        if (typeof torserver[name] === 'function' && !torserver[name].__ruTorrents) torserver[name] = keepSaved(torserver[name]);
    });
    if (torserver && typeof torserver.clear === 'function' && !torserver.clear.__ruTorrents) {
        var clearTs = torserver.clear;
        torserver.clear = function () { clears++; return clearTs.apply(this, arguments); };
        torserver.clear.__ruTorrents = true;
    }

    var template = Lampa.Template;
    if (template && typeof template.get === 'function' && !template.get.__ruTorrents) {
        var getTemplate = template.get;
        template.get = function (name, vars) {
            try {
                if (vars && vars.path && vars.path_human && (name === 'torrent_file_serial' || name === 'torrent_file')) {
                    var raw = vars.path_human;
                    // Lampa: TMDB's name when it has one, else «N / path» — only the latter is replaced
                    if (name === 'torrent_file_serial' && vars.episode && String(vars.fname || '').slice(-raw.length) === raw) vars.fname = cleanName(vars.path, vars.episode);
                    if (name === 'torrent_file' && vars.title === raw) vars.title = cleanName(vars.path, 0);
                }
            } catch (err) { console.log('RuTorrents', 'file name', err && err.message); }
            return getTemplate.apply(this, arguments);
        };
        template.get.__ruTorrents = true;
    }

    // 6) Filter menu without the freeze. Lampa builds it (components/torrents.js buildFilterd) by checking every release
    //    against each of its 911 voice names: Game of Thrones, 880 releases → 997 ms of frozen screen on the TV
    //    (2026-10-18), every time «Торренты» opens. The menu is only the union of voices / trackers / seasons in order of
    //    discovery, so it is found here at once and Lampa gets a few stand-in releases carrying exactly that, in that
    //    order: every tracker and season in the first one, the voices in runs of Lampa's list order (one release each,
    //    Lampa walks its list per release). Same menu; the real releases get `info` filled in as Lampa would.
    //    VOICES = Lampa 3.3.7's list (TitleParser voices); a name Lampa adds later still comes through `info.voices`.
    var VOICES = ["Анастасия Гайдаржи + Андрей Юрченко","Студии Суверенного Лепрозория","Студия Пиратского Дубляжа","IgVin &amp; Solncekleshka","Gremlin Creative Studio","Alternative Production","HelloMickey Production","Bubble Dubbing Company","Н.Севастьянов seva1988","XDUB Dorama + Колобок","Мобильное телевидение","СПД - Сладкая парочка","Selena International","Black Street Records","Intra Communications","BBC Saint-Petersburg","Melodic Voice Studio","Voice Project Studio","Несмертельное оружие","Петербургский дубляж","Studio Victory Аsia","Asian Miracle Group","True Dubbing Studio","Lizard Cinema Trade","National Geographic","Позитив-Мультимедиа","Премьер Мультимедиа","Уолт Дисней Компани","Parovoz Production","Shadow Dub Project","Zone Vision Studio","Анастасия Гайдаржи","The Kitchen Russia","Малиновский Сергей","Family Fan Edition","Paramount Pictures","Иванова и П. Пашут","Так Треба Продакшн","Хихикающий доктор","Четыре в квадрате","Project Web Mania","Paramount Channel","Back Board Cinema","Zoomvision Studio","Universal Channel","RedDiamond Studio","НеЗупиняйПродакшн","Селена Интернешнл","Студия «Стартрек»","Колодій Трейлерів","Universal Russia","Paramount Comedy","Андрей Питерский","Реальный перевод","MC Entertainment","Екатеринбург Арт","Lucky Production","Cowabunga Studio","Анатолий Ашмарин","Васька Куролесов","Brain Production","Квадрат Малевича","Первый канал ОРТ","Русский Репортаж","Сolumbia Service","Sunshine Studio","GreenРай Studio","New Dream Media","DeadLine Studio","Воробьев Сергей","DeeAFilm Studio","Николай Дроздов","Денис Шадинский","Cartoon Network","Amazing Dubbing","Volume-6 Studio","Антонов Николай","Ульпаней Эльром","Cinema Prestige","AnimeSpace Team","CinemaSET GROUP","XvidClub Studio","З Ранку До Ночі","Максим Логинофф","Студия Горького","Ушастая озвучка","Hamster Studio","Agatha Studdio","SunshineStudio","Kulzvuk Studio","Вартан Дохалов","Viasat History","DIVA Universal","KosharaSerials","Julia Prosenuk","SovetRomantica","Mallorn Studio","TUMBLER Studio","CrazyCatStudio","Syfy Universal","Horizon Studio","Анатолий Гусев","Максим Жолобов","RedRussian1337","Creative Sound","Garsu Pasaulis","visanti-vasaer","GoodTime Media","Кирдин | Stalk","Anything-group","Goodtime Media","Jakob Bellmann","Витя «говорун»","Л. Володарский","Леша Прапорщик","Медиа-Комплекс","Прайд Продакшн","Русский дубляж","Союзмультфильм","Студия Колобок","Red Head Sound","LE-Production","ViruseProject","Victory-Films","Jetvis Studio","Greb&Creative","5-й канал СПб","Dream Records","Filiza Studio","SHIZA Project","Bars MacAdams","Nazel & Freya","Vulpes Vulpes","Храм Дорам ТВ","АРК-ТВ Studio","Film Prestige","Rainbow World","Banyan Studio","Bonsai Studio","Мадлен Дюваль","VO-Production","Voice Project","Flarrow Films","Видеопродакшн","Хоррор Мэйкер","Lizard Cinema","Фортуна-Фильм","VIP Serial HD","Старый Бильбо","Семыкина Юлия","Штамп Дмитрий","Arasi project","ARRU Workshop","Byako Records","FiliZa Studio","Gezell Studio","HamsterStudio","PCB Translate","Renegade Team","Sci-Fi Russia","The Mike Rec.","VO-production","Мика Бондарик","Наталья Гурзо","Премьер Видео","Трамвай-фильм","Кубик в Кубе","Кураж-Бамбей","Первый канал","Trdlo.studio","Студия Райдо","AniLibria.TV","RG.Paravozik","Profix Media","AlphaProject","AnimeReactor","Кармен Видео","Korean Craze","Sony Channel","Train Studio","Фильмэкспорт","Кирилл Сагач","ViP Premiere","Деваль Видео","RussianGuy27","HaseRiLLoPaW","Сергей Дидок","Mystery Film","Psychotronic","КонтентикOFF","Говинда Рага","Horror Maker","Альтера Парс","Видеоимпульс","Мьюзик-трейд","Тоникс Медиа","Элегия фильм","Oneinchnales","Кинопремьера","A. Lazarchuk","Animereactor","BadCatStudio","DreamRecords","General Film","Ivnet Cinema","RG Paravozik","sweet couple","VictoryFilms","VulpesVulpes","Wayland team","Гей Кино Гид","Нурмухаметов","Е. Хрусталёв","К. Поздняков","Н. Золотухин","Новый Дубляж","Р. Янкелевич","С. Кузьмичёв","С. Щегольков","Синема Трейд","Синта Рурони","Точка Zрения","КОМНАТА ДИДИ","FocusStudio","Gears Media","GladiolusTV","RecentFilms","NEON Studio","Володарский","Мастер Тэйп","XDUB Dorama","Sound-Group","Sony Sci-Fi","Good People","JWA Project","Nika Lenina","RiZZ_fisher","New Records","КураСгречей","Неоклассика","CrezaStudio","Видеосервис","BTI Studios","Eurochannel","Варус-Видео","HiWay Grope","Эй Би Видео","Nickelodeon","StudioFilms","Paul Bunyan","Inter Video","Franek Monk","Другое кино","Севастьянов","Lazer Video","Max Nabokov","Завгородний","SnowRecords","Crunchyroll","Gold Cinema","Прямостанов","Огородников","Кенс Матвей","1001 cinema","Cactus Team","Description","DVD Classic","Gala Voices","hungry_inri","Neoclassica","Oghra-Brown","Rebel Voice","Saint Sound","SakuraNight","TF-AniGroup","TrainStudio","Zone Studio","Zone Vision","Варус Видео","Г. Либергал","Г. Румянцев","Е. Гаевский","И. Сафронов","И. Степанов","Лазер Видео","Малиновский","Новый Канал","Петербуржец","С. Визгунов","С. Кузнецов","Студия Трёх","Цікава Ідея","Я. Беллманн","Studio Band","ApofysTeam","Карповский","LevshaFilm","1001cinema","CP Digital","Интерфильм","Комедия ТВ","Ох! Студия","SilverSnow","NewStation","StudioBand","Rain Death","Первый ТВЧ","HiWayGrope","Animegroup","Shachiburi","CactusTeam","Sony Turbo","AXN Sci-Fi","Т.О Друзей","West Video","East Dream","Sound Film","MaxMeister","VoicePower","CoralMedia","VSI Moscow","VGM Studio","Студия NLS","Хуан Рохас","TatamiFilm","диктор CDV","Pazl Voice","Саня Белый","Мост-Видео","AimaksaLTV","Contentica","Инфо-фильм","Электричка","Бусов Глеб","AvePremier","BraveSound","CinemaTone","DniproFilm","ELEKTRI4KA","eraserhead","Fox Russia","Mega-Anime","MifSnaiper","Nice-Media","PiratVoice","Postmodern","Reanimedia","Sky Voices","SkyeFilmTV","Костюкевич","Толстобров","Б. Федоров","Ващенко С.","Глуховский","Держиморда","Е. Гранкин","И. Еремеев","К. Филонов","Мост Видео","Н. Антонов","Н. Дроздов","Новый диск","Переводман","С. Казаков","С. Лебедев","С. Макашов","Союз Видео","ТВ XXI век","Ю. Немахов","Dream Cast","Причудики","NewStudio","Red Media","Синема УС","SDI Media","CasStudio","turok1990","HighHopes","AniLibria","FanStudio","Sedorelli","Flux-Team","Kobayashi","KinoGolos","Fox Crime","Discovery","GREEN TEA","Persona99","3df voice","ShinkaDan","АрхиТеатр","СВ-Студия","FilmsClub","fiendover","Воротилин","LakeFilms","Кириллица","AniPLague","JoyStudio","Формат AB","AveBrasil","Невафильм","OnisFilms","Neo-Sound","Муравский","BeniAffet","Янкелевич","AveDorama","Киномания","CBS Drama","Novamedia","NewComers","Ghostface","Sephiroth","Andre1288","DoubleRec","Astana TV","Останкино","Видеобаза","CLS Media","Seoul Bay","Хрусталев","Золотухин","Videogram","AAA-Sound","Epic Team","GoodVideo","Gramalant","INTERFILM","Kinomania","No-Future","RainDeath","RATTLEBOX","Sawyer888","SmallFilm","SOLDLUCK2","SpaceDust","Timecraft","Total DVD","Video-BIZ","VIZ Media","Васильцев","Григорьев","ААА-sound","Амальгама","Весельчак","Деньщиков","Шадинский","ЕА Синема","Зереницын","И. Клушин","Имидж-Арт","Карапетян","Машинский","Мительман","Рыжий пес","С. Дьяков","Самарский","СВ Студия","Советский","Солодухин","ТО Друзей","Ю. Сербин","Ю. Товбин","AnimeVost","Omskbird","LostFilm","AlexFilm","IdeaFilm","ColdFilm","KinoView","Jimmy J.","Дольский","Гаврилов","Алексеев","Визгунов","Либергал","Кузнецов","Горчаков","Gravi-TV","Murzilka","STEPonee","NovaFilm","Kerems13","Fox Life","AzOnFilm","SorzTeam","Гаевский","СВ-Дубль","GoldTeam","DexterTV","AniMedia","ANIvoice","JeFerSon","RealFake","AniMaunt","TurkStar","Медведев","FilmGate","Логинофф","Loginoff","Animedub","GostFilm","ClubFATE","Hallmark","Тимофеев","Дьяконов","Лексикон","Superbit","VideoBIZ","WestFilm","kubik&ko","Марченко","Журавлев","Карусель","Barin101","Amalgama","Кинолюкс","AB-Video","Пирамида","Нарышкин","Дубровин","Махонько","Хлопушка","АрхиАзия","Ultradox","Мельница","Бессонов","Бахурани","Индия ТВ","AdiSound","ALEKS KV","AuraFilm","DeadLine","Extrabit","Foxlight","GetSmart","ImageArt","Marclail","metalrus","Milirina","MiraiDub","MOYGOLOS","OMSKBIRD","Radamant","RoxMarty","st.Elrom","VashMax2","VendettA","XL Media","Артемьев","Васильев","Савченко","Воронцов","Войсовер","Домашний","Е. Лурье","Е. Рудой","Ист-Вест","ЛанселаП","Ленфильм","Заугаров","Мосфильм","Оверлорд","С. Рябов","Супербит","Толмачев","Ю. Живов","Paradox","BaibaKo","Jaskier","Колобок","Михалев","Дохалов","SoftBox","MUZOBOZ","ZM-Show","Levelin","Немахов","Яроцкий","BadBajo","СВ-Кадр","Позитив","RusFilm","Назаров","Сыендук","Яковлев","Lord32x","Onibaku","Trina_D","Hamster","AniFilm","HDrezka","ShowJet","BukeDub","SomeWax","Anifilm","TVShows","РуФилмс","Пифагор","AniStar","Netflix","Octopus","MixFilm","Рутилов","Elysium","FireDub","AveTurk","Багичев","Дасевич","Twister","Морозов","Sam2007","SesDizi","AnyFilm","Urasiko","Wakanim","Латышев","Ващенко","Сонотек","Никитин","Сонькин","Кипарис","Королёв","RUSCICO","Филонов","Ошурков","Герусов","Пятница","5 канал","Amalgam","Anistar","AniWayt","datynet","DeadSno","Eladiel","ELYSIUM","F-TRAIN","FoxLife","Janetta","Kолобок","LeDoyen","Liga HQ","lord666","Macross","McElroy","NemFilm","OpenDub","PashaUp","SOFTBOX","To4kaTV","TV 1000","VicTeam","ZM-SHOW","Клюквин","Матвеев","Смирнов","Бибиков","Абдулов","Данилов","sf@irat","Королев","Люсьена","Омикрон","Парадиз","Пепелац","Синхрон","Сокуров","Хихидок","AniBaza","Ozz.tv","Сербин","Кравец","SNK-TV","Amedia","Гоблин","Kiitos","Есарев","Санаев","Шварко","Карцев","Кашкин","Мудров","Иванов","Котова","Kansai","ZEE TV","AniDUB","Ancord","Berial","Cuba77","OSLIKt","Tycoon","Курдов","Кошкин","Stevie","Лагута","Кондор","Киреев","FocusX","Пронин","neko64","Shaman","GalVid","D.I.M.","Н-Кино","Товбин","binjak","Акцент","Козлов","Нева-1","Milvus","Готлиб","Zerzia","Дьяков","Вольга","Строев","Alezan","ДиоНиК","Стасюк","TV1000","NewDub","Набиев","Светла","Nastia","Emslie","100 ТВ","4u2ges","Azazel","BD CEE","Boльгa","den904","Elegia","Gemini","Jetvis","JimmyJ","KANSAI","kiitos","L0cDoG","LeXiKC","Lisitz","madrid","Mikail","MrRose","Ozz TV","Prolix","RedDog","Rumble","Satkur","Selena","Suzaku","WiaDUB","WVoice","Zendos","Агапов","Акопян","Шуваев","АБыГДе","Акалит","Альянс","Анубис","Anubis","Арк-ТВ","Бойков","Вихров","Векшин","Гризли","Гундос","Пучков","Живаго","Жучков","Зебуро","Килька","Лапшин","Лизард","Миняев","НЕВА 1","НЛО-TV","Ракурс","Россия","С.Р.И.","KOleso","Гуртом","ТВ СПб","Швецов","OnWave","DZUSKI","Kerob","To4ka","Чадов","Живов","ВГТРК","Elrom","Игмар","Котов","РенТВ","Рыбин","Ozeon","Cmert","Штейн","zamez","Гланц","Белов","Anika","Lupin","Ryc99","ko136","Рябов","Amber","Arisu","DeMon","Велес","Акира","Ворон","Рудой","С.Р.И","Лайко","D2Lab","Jetix","Попов","Хабар","Интер","AniUA","D2lab","erogg","IНТЕР","JetiX","PaDet","RinGo","seqw0","SHIZA","Solod","ssvss","Мишин","АнВад","Бигыч","Рукин","Штамп","Новий","Перец","Райдо","ТВЧ 1","Laci","ETV+","Vano","Jade","RAIM","Andy","Нота","Твин","ИДДК","Voiz","CPIG","Dice","Gits","ICTV","jept","KIHO","Line","SGEV","Tori","Troy","Twix","Чуев","Инис","Ирэн","ТВ-3","ТВИН","ДТВ","FOX","НТВ","СТС","ICG","ТВЦ","2x2","MTV","Oni","JAM","AMS","DDV","AMC","НСТ","IVI","КТК","Че!","MGM","МИР","ТНТ","FDV","ТВ3","LDV","1+1","2+2","2х2","AOS","CDV","MCA","QTV","TB5","VHS","АМС","ГКГ","ИГМ","НТН","РТР","ТВ6","ТРК","UKR","D1","R5","К9"];
    var VOICES_LOW = VOICES.map(function (v) { return v.toLowerCase(); });

    // Lampa's TitleParser.voices: names of the list found in the title, in list order
    function titleVoices(title) {
        var low = String(title || '').toLowerCase(), out = [];
        VOICES.forEach(function (v, k) { if (out.indexOf(v) < 0 && low.indexOf(VOICES_LOW[k]) >= 0) out.push(v); });
        return out;
    }

    function filterMenu(list) {
        if (!list.length) return [];
        var titles = [], at = [], len = 0, trackers = [], seasons = [], infoFirst = Object.create(null), found = [];
        list.forEach(function (e, i) {
            if (!e.info) e.info = { voices: titleVoices(e.Title) };
            var t = String(e.Title || '').toLowerCase() + '\n';
            at.push(len); titles.push(t); len += t.length;
            String(e.Tracker || '').split(',').forEach(function (x) { x = x.trim(); if (trackers.indexOf(x) < 0) trackers.push(x); });
            ((e.general && e.general.seasons) || []).forEach(function (x) { x += ''; if (seasons.indexOf(x) < 0) seasons.push(x); });
            (e.info.voices || []).forEach(function (v) { v = String(v).toLowerCase(); if (!(v in infoFirst)) infoFirst[v] = i; });
        });
        titles = titles.join('');
        // pairs of letters present in the titles: a voice with a pair that is not there can't be in any title (most of the 911)
        var pairs = new Set();
        for (var c = 0; c + 1 < titles.length; c++) pairs.add(titles.charCodeAt(c) * 65536 + titles.charCodeAt(c + 1));
        var owner = function (pos) {
            var lo = 0, hi = at.length - 1;
            while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (at[mid] <= pos) lo = mid; else hi = mid - 1; }
            return lo;
        };
        VOICES_LOW.forEach(function (low, k) {
            var first = low in infoFirst ? infoFirst[low] : Infinity, maybe = true;
            for (var c = 0; c + 1 < low.length && maybe; c++) maybe = pairs.has(low.charCodeAt(c) * 65536 + low.charCodeAt(c + 1));
            var p = maybe ? titles.indexOf(low) : -1;
            if (p >= 0) first = Math.min(first, owner(p));
            if (first !== Infinity) found.push({ i: first, k: k, name: VOICES[k] });
            delete infoFirst[low];
        });
        Object.keys(infoFirst).forEach(function (n, j) { found.push({ i: infoFirst[n], k: VOICES.length + j, name: n }); });
        found.sort(function (x, y) { return x.i - y.i || x.k - y.k; });
        var runs = [[]];
        found.forEach(function (f, n) {
            if (n && f.k <= found[n - 1].k) runs.push([]);
            runs[runs.length - 1].push(f.name);
        });
        return runs.map(function (voices, n) {
            return { Title: '', Tracker: n ? trackers[0] : trackers.join(','), info: { voices: voices }, general: { seasons: n ? [] : seasons } };
        });
    }

    function patch() {
        if (!window.Lampa || !Lampa.Parser || !Lampa.Parser.get || Lampa.Parser.get.__ruTorrents) return false;
        var orig = Lampa.Parser.get;

        // the torrents component keeps exactly this object as its `results`
        // non-enumerable: Lampa serialises the activity object into localStorage
        function attach(params, json) {
            if (params && typeof params === 'object') Object.defineProperty(params, '__ruJson', { value: json, writable: true, configurable: true, enumerable: false });
        }

        // 12) Spare parsers (owner, 2026-11-04; two of them and joined since 2026-12-10). The configured parser is jac.red
        //     (CUB's server module «engineer» rewrites the parser settings to it at every start), and alone it is not
        //     enough: for «Jackass 3D / Чудаки 3D» it found nothing — it knows those releases as «Чудаки 3» — while
        //     jr.maxvol.pro found 8 and jac.black 4, two of them from yts with 96 seeders; the old films around it had 3–6
        //     releases. jac-red.ru, the only spare till then, did not answer from the TV's network at all (6 s lost on
        //     every such search). So two spares are asked together, through Lampa's own Jackett request (Parser.jackett:
        //     same filters, same native channel): jr.maxvol.pro — jac.red's base behind another search — and jac.black —
        //     a base of its own, foreign trackers included. They are asked when the configured parser fails, finds fewer
        //     than FEW releases, or has not answered in SPARE_AFTER; they get SPARE_WAIT, and what they found is joined to
        //     the configured parser's releases (the same release twice becomes one row in mergeSame).
        var SPARES = ['https://jr.maxvol.pro', 'http://jac.black'], SPARE_AFTER = 6000, SPARE_WAIT = 4000, FEW = 10;
        function count(json) { return json && json.Results ? json.Results.length : 0; }
        function ask(params, oncomplite, onerror) {
            var useSpare = Lampa.Parser.jackett && Lampa.Storage.field('parser_torrent_type') === 'jackett';
            if (!useSpare) return orig.call(Lampa.Parser, params, oncomplite, onerror);
            var settled = false, main = null, spares = null, pending = 0, late = false, timer, wait; // main/spares: { json } or { error }
            var done = function (fn, arg) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                clearTimeout(wait);
                fn(arg);
            };
            var join = function (answers) { // the first answer with the releases of all of them
                var out = {}, list = [];
                Object.keys(answers[0]).forEach(function (k) { out[k] = answers[0][k]; });
                answers.forEach(function (json) { list = list.concat(json.Results || []); });
                out.Results = list;
                return out;
            };
            var decide = function () {
                if (settled) return;
                if (main && count(main.json) >= FEW) return done(oncomplite, main.json); // enough: as Lampa got it
                if (!spares) {
                    if (main) startSpares(main.error ? 'error' : count(main.json) ? 'only ' + count(main.json) + ' found' : 'nothing found');
                    return;
                }
                if (pending && !late) return; // the spares still have their time
                var answers = (main ? [main] : []).concat(spares).filter(function (a) { return a.json; }).map(function (a) { return a.json; });
                var total = answers.reduce(function (n, json) { return n + count(json); }, 0);
                if (!main) { // the configured parser is still silent: the spares' releases now, an empty hand waits for it
                    if (total) { console.log('RuTorrents', 'spare parsers answered', total); done(oncomplite, join(answers)); }
                    return;
                }
                if (!answers.length) return done(onerror, main.error);
                console.log('RuTorrents', 'spare parsers added', total - count(main.json), 'to', count(main.json));
                done(oncomplite, join(answers));
            };
            var startSpares = function (why) {
                if (spares || settled) return;
                console.log('RuTorrents', 'spare parsers asked:', why);
                spares = SPARES.map(function () { return {}; });
                pending = SPARES.length;
                wait = setTimeout(function () { late = true; decide(); }, SPARE_WAIT);
                SPARES.forEach(function (base, i) {
                    var got = function (key, value) { if (spares[i].json || spares[i].error) return; spares[i][key] = value; pending--; decide(); };
                    Lampa.Parser.jackett(params, base, '', 1, function (json) { got('json', json || {}); }, function (e) { got('error', e || 'error'); });
                });
            };
            timer = setTimeout(function () { startSpares('no answer in ' + SPARE_AFTER / 1000 + ' s'); }, SPARE_AFTER);
            orig.call(Lampa.Parser, params, function (json) { main = { json: json || {} }; decide(); }, function (e) { main = { error: e }; decide(); });
        }

        function run(params, oncomplite, onerror) {
            return ask(params, function (json) {
                try { process(json, params); attach(params, json); } catch (e) { console.log('RuTorrents', 'process error', e && e.message); }
                oncomplite(json);
            }, onerror);
        }

        var wrapped = function (params, oncomplite, onerror) {
            var p = prefetched;
            if (p && !params.from_search && searchKey(params) === p.key && Date.now() - p.time < PREFETCH_TTL) {
                prefetched = null;
                var serve = function () {
                    if (!p.json) return run(params, oncomplite, onerror); // the prefetch failed — ask again
                    attach(params, p.json);
                    oncomplite(p.json);
                };
                if (p.done) setTimeout(serve, 0); else p.waiters.push(serve);
                return;
            }
            return run(params, oncomplite, onerror);
        };

        // the card opened → ask the parsers what its «Торренты» button will ask (components/full start.js)
        // The answer warms the card's release only while the card is still open: it may come after the viewer left (the
        // parsers take seconds), and a warm-up then stopped the next card's and kept a release alive for 20 min.
        // An answer that never comes (Parser.clear() of a search drops it — «искать торренты в поиске» is on) must not hold
        // «Торренты»: past the parsers' own time, the spare's and a margin, it counts as failed and «Торренты» asks again.
        var openCards = {};
        Lampa.Listener.follow('full', function (e) {
            if (e.type !== 'complite' || !e.data || !e.data.movie || !Lampa.Storage.field('parser_use')) return;
            var card = e.data.movie;
            openCards[card.id] = (openCards[card.id] || 0) + 1;
            var params = { url: '', component: 'torrents', search: buttonSearch(card), search_one: card.title, search_two: card.original_title, movie: card, page: 1 };
            var p = prefetched = { key: searchKey(params), id: card.id, time: Date.now(), done: false, json: null, waiters: [] };
            setTimeout(function () { if (!p.done) finish(p); }, SPARE_AFTER + SPARE_WAIT + 2000 * (parseInt(Lampa.Storage.field('parse_timeout'), 10) || 15) + 5000);
            run(params, function (json) {
                p.json = json;
                finish(p);
                if (!openCards[card.id]) return;
                try { warmUp(card, json); } catch (err) { console.log('RuTorrents', 'warm-up error', err && err.message); }
            }, function () { finish(p); });
        });

        // the card closed (back from it, not into its torrents) → drop its answer and its warm-up
        Lampa.Listener.follow('activity', function (e) {
            if (e.type !== 'destroy' || e.component !== 'full' || !e.object) return;
            if (openCards[e.object.id] && !--openCards[e.object.id]) delete openCards[e.object.id];
            if (prefetched && e.object.id == prefetched.id) prefetched = null;
            if (warm && e.object.id == warm.id) stopWarm();
        });
        // another release pressed → the warmed one is not needed; the player started → TorrServer has a reader now
        Lampa.Listener.follow('torrent', function (e) {
            if (e.type === 'onenter' && warm && e.element && e.element.Title !== warm.title) stopWarm();
        });
        // 'start' = Lampa's own player; MX and other external players get 'external' (core launchExternalPlayer) and no 'start'
        if (Lampa.Player && Lampa.Player.listener) ['start', 'external'].forEach(function (name) { Lampa.Player.listener.follow(name, stopWarm); });

        // a file list is shown → remember its release for the card (render comes once per file, one write per list);
        // a file is played → remember the file too
        var shown = '';
        Lampa.Listener.follow('torrent_file', function (e) {
            if (e.type === 'list_open') shown = '';
            if ((e.type !== 'render' && e.type !== 'onenter') || !e.element || !e.element.torrent_hash) return;
            var movie = (e.params && e.params.movie) || e.element.card, hash = String(e.element.torrent_hash).toLowerCase();
            if (!movie || !movie.id || (e.type === 'render' && shown === hash)) return;
            shown = hash;
            try { rememberOpened(movie, hash, e.type === 'onenter' ? e.element.id : undefined); } catch (err) { console.log('RuTorrents', 'remember error', err && err.message); }
            // a file is played: TorrServer's list of streamed files restarts here, so later it holds only this session —
            // the file started now and those MX goes on to (its playlist moves forward)
            if (e.type === 'onenter') {
                try { notePlay(hash, e.element.id, e.element.playlist); } catch (err) { console.log('RuTorrents', 'note play error', err && err.message); }
                var net = new Lampa.Reguest();
                net.timeout(3000);
                net.silent(Lampa.Torserver.url().replace(/\/$/, '') + '/viewed', function () {}, function () {}, JSON.stringify({ action: 'rem', hash: hash, file_index: -1 }), { dataType: 'text' });
            }
        });
        Lampa.Listener.follow('full', addContinue);
        Lampa.Listener.follow('torrent', addBitrate);
        Lampa.Listener.follow('full', cardButtons);
        wrapped.__ruTorrents = true;
        Lampa.Parser.get = wrapped;

        // Lampa ends every sort with sortWithViewed (already-opened releases pinned on top). After it:
        // keep the pin, then our rank, then the chosen sort's own order (index = stable tie-break).
        var Orig = Lampa.Component && Lampa.Component.get && Lampa.Component.get('torrents');
        if (Orig && !Orig.__ruTorrents) {
            var Comp = function (object) {
                Orig.call(this, object);
                // a film without its own filter starts unfiltered (Lampa falls back to the last filter used anywhere)
                this.getFilterData = function () {
                    var all = Lampa.Storage.get('torrents_filter_data', '{}') || {};
                    return orderedFilter(all[this.cardID()] || {});
                };
                var buildFilterd = this.buildFilterd;
                if (typeof buildFilterd === 'function') this.buildFilterd = function () {
                    var r = object && object.__ruJson, all = r && r.Results;
                    if (!all) return buildFilterd.apply(this, arguments);
                    r.Results = filterMenu(all);
                    try { return buildFilterd.apply(this, arguments); } finally { r.Results = all; }
                };
                var base = this.sortWithViewed;
                if (typeof base !== 'function') return;
                this.sortWithViewed = function () {
                    base.apply(this, arguments);
                    var r = object && object.__ruJson;
                    if (!r || !r.Results) return;
                    r.Results = r.Results.map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) {
                        return (y.a.viewed ? 1 : 0) - (x.a.viewed ? 1 : 0) || (y.a[RANK] || 0) - (x.a[RANK] || 0) || x.i - y.i;
                    }).map(function (x) { return x.a; });
                };
            };
            Comp.prototype = Orig.prototype;
            Comp.__ruTorrents = true;
            Lampa.Component.add('torrents', Comp);
        }

        // 1.0–1.3 used their own sort key, which Lampa's sort menu doesn't list → back to Lampa's default
        if (Lampa.Storage.get('torrents_sort', 'popular') === 'RuSeeders') Lampa.Storage.set('torrents_sort', 'popular');

        // 7a) at start — as soon as quick-start (the episode choice) is loaded, so the home tiles are drawn from the record
        //     caught up (TV 2026-11-10: a fixed 5 s came after the tile, which showed the old episode until the next start) —
        //     and when Lampa is shown again
        (function first(n) { if (window.lampa_tv_pick_episode) catchUp(); else if (n < 50) setTimeout(function () { first(n + 1); }, 100); })(0);
        if (typeof document !== 'undefined' && document.addEventListener) {
            var caught = Date.now();
            document.addEventListener('visibilitychange', function () {
                if (document.visibilityState !== 'visible' || Date.now() - caught < 30000) return;
                caught = Date.now();
                catchUp();
            });
        }

        console.log('RuTorrents', 'ready', window.lampa_tv_ru_torrents);
        return true;
    }

    if (!patch()) {
        var tries = 0;
        var t = setInterval(function () { if (patch() || ++tries > 60) clearInterval(t); }, 500);
    }
})();
