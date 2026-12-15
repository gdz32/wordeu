const { createClient } = require('@supabase/supabase-js'); const fs = require('fs');
const URL_ = process.env.SUPABASE_URL || 'http://127.0.0.1:54330';
const KEY = process.env.SUPABASE_KEY || fs.readFileSync(__dirname + '/anon.key', 'utf8');
let pass = 0, fail = 0;
const ok = (c, name, extra) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c ? '' : '  -> ' + JSON.stringify(extra))); };
const mk = async (signIn = true) => { const c = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  if (signIn) { const r = await c.auth.signInAnonymously(); c.uid = r.data.user.id; } return c; };
const call = async (c, fn, args) => { const r = await c.rpc(fn, args); return r.error ? { err: r.error.message } : { data: r.data }; };
(async () => {
  const anon = await mk(false), A = await mk(), B = await mk(), C = await mk();
  // --- not signed in
  ok((await call(anon, 'create_game', { p_name: 'x', p_lang: 'en' })).err, 'anon cannot create a game');
  ok((await call(anon, 'game_state', { p_game_id: 'AAAAAA' })).err, 'anon cannot read game state');
  for (const t of ['games', 'game_players', 'game_secrets', 'game_guesses', 'events'])
    ok((await anon.from(t).select('*')).error, 'anon cannot select ' + t);
  // --- create / join
  ok((await call(A, 'create_game', { p_name: '  ', p_lang: 'en' })).err === 'Please enter your name', 'empty name rejected');
  const g = (await call(A, 'create_game', { p_name: 'Alice<b>', p_lang: 'en' })).data;
  ok(/^[A-Z2-9]{6}$/.test(g), 'game code looks right', g);
  ok((await call(B, 'join_game', { p_game_id: 'ZZZZZ9', p_name: 'Bob' })).err === 'Game not found', 'join unknown game');
  let st = (await call(B, 'game_state', { p_game_id: g })).data;
  ok(st && st.member === false && !st.players && st.playerCount === 1, 'non-member sees only a stub', st);
  ok((await call(B, 'join_game', { p_game_id: g.toLowerCase(), p_name: 'Bob' })).data === 'joined', 'B joins (lower-case code)');
  ok((await call(B, 'join_game', { p_game_id: g, p_name: 'Bob' })).data === 'rejoined', 'B rejoin');
  ok((await call(C, 'join_game', { p_game_id: g, p_name: 'Carol' })).err === 'Game is full', 'third player refused');
  // --- words
  ok((await call(A, 'make_guess', { p_game_id: g, p_word: 'CRANE' })).err === 'Waiting for opponent', 'no guessing before start');
  for (const [w, why] of [['CRAN', 'short'], ['HELLO', 'repeated letter'], ['CR4NE', 'digit'], ['CRANES', 'long'], [null, 'null']])
    ok((await call(A, 'set_word', { p_game_id: g, p_word: w })).err, 'bad word rejected: ' + why);
  ok(!(await call(A, 'set_word', { p_game_id: g, p_word: 'stick' })).err, 'A sets word (lower case)');
  ok((await call(A, 'set_word', { p_game_id: g, p_word: 'CRANE' })).err === 'Word already set', 'A cannot change word');
  st = (await call(A, 'game_state', { p_game_id: g })).data;
  ok(st.started === false && st.players[A.uid].word === 'STICK' && st.players[A.uid].wordSet, 'A sees own word, not started');
  ok((await call(C, 'set_word', { p_game_id: g, p_word: 'CRANE' })).err === 'Game not found', 'outsider cannot set a word');
  ok(!(await call(B, 'set_word', { p_game_id: g, p_word: 'CRANE' })).err, 'B sets word');
  st = (await call(B, 'game_state', { p_game_id: g })).data;
  ok(st.started && st.currentTurn === A.uid, 'game starts, creator goes first');
  ok(st.players[A.uid].word === '' && st.players[B.uid].word === 'CRANE', 'B cannot see A word during play', st.players);
  ok(JSON.stringify(st).indexOf('STICK') === -1, 'A word appears nowhere in what B receives');
  // --- direct table access as a signed-in player
  for (const t of ['game_players', 'game_secrets', 'game_guesses', 'events'])
    ok((await B.from(t).select('*')).error, 'player cannot select ' + t + ' directly');
  let r = await B.from('games').select('*'); ok(!r.error && r.data.length === 1 && r.data[0].id === g, 'player sees only own game row', r);
  r = await C.from('games').select('*'); ok(!r.error && r.data.length === 0, 'outsider sees no game rows', r);
  r = await B.from('games').update({ current_turn: B.uid, game_over: true }).eq('id', g).select(); ok(r.error || r.data.length === 0, 'player cannot update games directly', r);
  r = await B.from('game_secrets').insert({ game_id: g, user_id: B.uid, word: 'ZZZZZ' }); ok(r.error, 'player cannot insert secrets');
  for (const f of ['new_game', 'cleanup_old_games', 'clean_word'])
    ok((await call(B, f, f === 'new_game' ? { p_me: A.uid, p_name: 'x', p_lang: 'en', p_previous: null } : f === 'clean_word' ? { p_word: 'CRANE' } : {})).err, 'internal function not callable: ' + f);
  // --- turns and scoring
  ok((await call(B, 'make_guess', { p_game_id: g, p_word: 'STICK' })).err === 'Not your turn', 'B cannot guess out of turn');
  ok((await call(C, 'make_guess', { p_game_id: g, p_word: 'STICK' })).err === 'Game not found', 'outsider cannot guess');
  r = (await call(A, 'make_guess', { p_game_id: g, p_word: 'ocean' })); ok(r.data && r.data.matches === 4 && r.data.won === false, 'OCEAN vs CRANE = 4', r);
  ok((await call(A, 'make_guess', { p_game_id: g, p_word: 'CRANE' })).err === 'Not your turn', 'A cannot guess twice');
  ok((await call(B, 'make_guess', { p_game_id: g, p_word: 'HELLO' })).err, 'bad guess rejected');
  r = (await call(B, 'make_guess', { p_game_id: g, p_word: 'MOUND' })); ok(r.data && r.data.matches === 0, 'MOUND vs STICK = 0', r);
  r = (await call(A, 'make_guess', { p_game_id: g, p_word: 'NACRE' })); ok(r.data && r.data.matches === 5 && r.data.won === false, 'anagram scores 5 but is not a win', r);
  // --- notes
  ok(!(await call(B, 'set_letter_notes', { p_game_id: g, p_letter_states: { S: 'included', Q: 'excluded' }, p_confirmed: ['S'] })).err, 'B saves notes');
  ok((await call(B, 'set_letter_notes', { p_game_id: g, p_letter_states: {}, p_confirmed: ['A', 'B', 'C', 'D', 'E', 'F'] })).err, '6 confirmed letters rejected');
  ok((await call(C, 'set_letter_notes', { p_game_id: g, p_letter_states: {}, p_confirmed: [] })).err === 'Game not found', 'outsider cannot save notes');
  st = (await call(A, 'game_state', { p_game_id: g })).data;
  ok(st.players[B.uid].confirmedLetters.length === 1 && Object.keys(st.players[B.uid].letterStates).length === 0, 'A sees B confirmed count but not B notes');
  ok(st.players[A.uid].guesses.length === 2 && st.players[B.uid].guesses[0].word === 'MOUND' && st.players[B.uid].guesses[0].timestamp > 1e12, 'guesses listed in order with timestamps');
  // --- blitz
  await call(C, 'request_blitz', { p_game_id: g }); st = (await call(A, 'game_state', { p_game_id: g })).data; ok(st.blitzModeRequestedBy === null, 'outsider cannot request blitz');
  await call(A, 'request_blitz', { p_game_id: g }); await call(A, 'respond_blitz', { p_game_id: g, p_accept: true });
  st = (await call(A, 'game_state', { p_game_id: g })).data; ok(st.blitzModeRequestedBy === A.uid && !st.blitzMode, 'requester cannot accept own blitz request');
  await call(B, 'respond_blitz', { p_game_id: g, p_accept: false }); st = (await call(A, 'game_state', { p_game_id: g })).data; ok(!st.blitzMode && st.blitzModeRequestedBy === null, 'decline clears request');
  await call(B, 'request_blitz', { p_game_id: g }); await call(A, 'respond_blitz', { p_game_id: g, p_accept: true });
  st = (await call(A, 'game_state', { p_game_id: g })).data; ok(st.blitzMode && st.blitzModeRequestedBy === null, 'accept turns blitz on');
  ok((await call(A, 'make_guess', { p_game_id: g, p_word: 'WORLD' })).data && (await call(A, 'make_guess', { p_game_id: g, p_word: 'QUIET' })).data, 'blitz: A guesses twice in a row');
  // --- win
  ok((await call(A, 'rematch', { p_game_id: g, p_name: 'Alice' })).err === 'Game is not over', 'no rematch mid-game');
  r = (await call(B, 'make_guess', { p_game_id: g, p_word: 'STICK' })); ok(r.data && r.data.won && r.data.matches === 5, 'B wins', r);
  ok((await call(A, 'make_guess', { p_game_id: g, p_word: 'CRANE' })).err === 'Game is over', 'no guessing after the end');
  st = (await call(A, 'game_state', { p_game_id: g })).data;
  ok(st.gameOver && st.players[B.uid].won && !st.players[A.uid].won && st.players[B.uid].word === 'CRANE', 'after the end both words are shown', st.players);
  // --- rematch (both press at once)
  ok((await call(C, 'rematch', { p_game_id: g, p_name: 'Carol' })).err === 'Game not found', 'outsider cannot rematch');
  const [ra, rb] = await Promise.all([call(A, 'rematch', { p_game_id: g, p_name: 'Alice' }), call(B, 'rematch', { p_game_id: g, p_name: 'Bob' })]);
  ok(ra.data && ra.data === rb.data && ra.data !== g, 'simultaneous rematch gives one shared game', [ra, rb]);
  st = (await call(A, 'game_state', { p_game_id: ra.data })).data;
  ok(Object.keys(st.players).length === 2 && st.previousGameId === g && !st.started, 'rematch game has both players');
  ok((await call(A, 'rematch', { p_game_id: g, p_name: 'Alice' })).data === ra.data, 'pressing rematch again returns the same game');
  // --- German letters
  const d = (await call(A, 'create_game', { p_name: 'A', p_lang: 'de' })).data; await call(B, 'join_game', { p_game_id: d, p_name: 'B' });
  ok(!(await call(A, 'set_word', { p_game_id: d, p_word: 'küche' })).err, 'word with umlaut accepted'); await call(B, 'set_word', { p_game_id: d, p_word: 'BLUME' });
  r = (await call(A, 'make_guess', { p_game_id: d, p_word: 'MÜLBE' })); ok(r.data && r.data.matches === 4, 'guess with umlaut scored (MÜLBE vs BLUME = 4)', r);
  r = (await call(B, 'make_guess', { p_game_id: d, p_word: 'KÜCHE' })); ok(r.data && r.data.won, 'umlaut word can be won', r);
  // --- daily word
  r = await call(anon, 'daily_word', { p_lang: 'en' }); const today = new Date().toISOString().slice(0, 10);
  ok(r.data && r.data.date === today && /^[A-Z]{5}$/.test(r.data.word), 'daily word needs no sign-in', r);
  ok((await call(A, 'daily_word', { p_lang: 'en' })).data.word === r.data.word, 'same daily word for everyone');
  ok(/^.{5}$/.test(((await call(anon, 'daily_word', { p_lang: 'de' })).data || {}).word || ''), 'German daily word');
  ok((await call(anon, 'daily_word', { p_lang: 'zz' })).data === null, 'unknown language gives no word');
  for (const t of ['words', 'daily_words']) ok((await A.from(t).select('*')).error, 'player cannot select ' + t + ' directly');
  ok((await call(A, 'daily_hash', { p_day: today })).err, 'internal function not callable: daily_hash');
  // --- analytics
  ok(!(await call(A, 'log_event', { p_name: 'page_view', p_data: null })).err, 'log_event works');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
