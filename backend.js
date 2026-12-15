// Everything that talks to the server (Supabase) lives here. The rest of the
// app calls Backend.* and never touches the database client directly.
//
// Players are signed in anonymously the first time they need the server; the
// resulting user id is their player id. All game moves are server functions
// (see supabase/migrations) — the browser never holds the opponent's word.
var Backend = (function() {
    var cfg = window.APP_CONFIG || {};
    var client = null;
    var userPromise = null;
    var watcher = null;

    var POLL_MS = 3000;        // while live updates are not connected
    var SAFETY_POLL_MS = 15000; // while they are, in case one is missed

    function configured() {
        return !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
    }

    function getClient() {
        if (!client) {
            if (!configured()) throw new Error('Two-player games are not available right now');
            client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
                auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
            });
        }
        return client;
    }

    // Resolves with this player's id, signing in anonymously if needed.
    function ready() {
        if (!userPromise) {
            userPromise = Promise.resolve().then(function() {
                var sb = getClient();
                return sb.auth.getSession().then(function(res) {
                    var session = res.data && res.data.session;
                    if (session && session.user) return session.user.id;
                    return sb.auth.signInAnonymously().then(function(r) {
                        if (r.error || !r.data || !r.data.user) {
                            throw new Error((r.error && r.error.message) || 'Could not sign in');
                        }
                        return r.data.user.id;
                    });
                });
            });
            // A failed sign-in should be retried on the next attempt, not remembered
            userPromise.catch(function() { userPromise = null; });
        }
        return userPromise;
    }

    function rpc(name, args) {
        return ready().then(function() {
            return getClient().rpc(name, args || {});
        }).then(function(res) {
            if (res.error) throw new Error(res.error.message || 'Something went wrong');
            return res.data;
        });
    }

    // ----- watching a game -----

    function refresh() {
        var w = watcher;
        if (!w || w.busy) { if (w) w.again = true; return; }
        w.busy = true;
        w.again = false;
        rpc('game_state', { p_game_id: w.gameId }).then(function(game) {
            if (watcher !== w) return;
            w.lastOk = Date.now();
            w.callback(game);
        }).catch(function() {
            // offline or a blip: the next poll tries again
        }).then(function() {
            w.busy = false;
            if (watcher === w && w.again) refresh();
        });
    }

    // Calls callback(game) now and again every time the game changes.
    function watch(gameId, callback) {
        unwatch();
        var w = watcher = { gameId: gameId, callback: callback, live: false, busy: false, again: false, lastOk: 0 };
        refresh();
        ready().then(function() {
            if (watcher !== w) return;
            w.channel = getClient().channel('game-' + gameId)
                .on('postgres_changes',
                    { event: '*', schema: 'public', table: 'games', filter: 'id=eq.' + gameId },
                    refresh)
                .subscribe(function(status) {
                    w.live = status === 'SUBSCRIBED';
                    if (!w.live) return;
                    // The server says "subscribed" a few seconds before it really
                    // starts sending changes, so look again shortly afterwards.
                    refresh();
                    [2500, 6000].forEach(function(ms) {
                        setTimeout(function() { if (watcher === w) refresh(); }, ms);
                    });
                });
        }).catch(function() {});
        w.timer = setInterval(function() {
            if (document.hidden) return;
            if (!w.live || Date.now() - w.lastOk > SAFETY_POLL_MS) refresh();
        }, POLL_MS);
    }

    function unwatch() {
        var w = watcher;
        watcher = null;
        if (!w) return;
        clearInterval(w.timer);
        if (w.channel) { try { getClient().removeChannel(w.channel); } catch (e) {} }
    }

    // Coming back to the tab or back online: don't wait for the next poll
    document.addEventListener('visibilitychange', function() { if (!document.hidden) refresh(); });
    window.addEventListener('online', refresh);

    return {
        configured: configured,
        ready: ready,
        watch: watch,
        unwatch: unwatch,
        refresh: refresh,
        isLive: function() { return !!(watcher && watcher.live); }, // live updates connected?
        createGame: function(name, lang) { return rpc('create_game', { p_name: name, p_lang: lang }); },
        joinGame: function(gameId, name) { return rpc('join_game', { p_game_id: gameId, p_name: name }); },
        fetchGame: function(gameId) { return rpc('game_state', { p_game_id: gameId }); },
        setWord: function(gameId, word) { return rpc('set_word', { p_game_id: gameId, p_word: word }); },
        guess: function(gameId, word) { return rpc('make_guess', { p_game_id: gameId, p_word: word }); },
        requestBlitz: function(gameId) { return rpc('request_blitz', { p_game_id: gameId }); },
        respondBlitz: function(gameId, accept) { return rpc('respond_blitz', { p_game_id: gameId, p_accept: !!accept }); },
        saveNotes: function(gameId, letterStates, confirmed) {
            return rpc('set_letter_notes', { p_game_id: gameId, p_letter_states: letterStates, p_confirmed: confirmed });
        },
        rematch: function(gameId, name) { return rpc('rematch', { p_game_id: gameId, p_name: name }); },
        // Today's word for solo play. Needs no sign-in.
        dailyWord: function(lang) {
            return Promise.resolve().then(function() {
                return getClient().rpc('daily_word', { p_lang: lang });
            }).then(function(res) {
                if (res.error) throw new Error(res.error.message);
                return res.data;
            });
        },
        logEvent: function(name, data) {
            if (!configured()) return;
            rpc('log_event', { p_name: name, p_data: data || null }).catch(function() {});
        }
    };
})();
