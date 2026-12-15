const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:54330/';
// LIVE=<supabase host> lets the pages reach a real project (through HTTPS_PROXY if set)
const LIVE = process.env.LIVE || '';
let pass = 0, fail = 0; const ok = (c, n, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + JSON.stringify(x))); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const proxy = LIVE && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } : undefined;
  const browser = await chromium.launch({ proxy });
  const mkPage = async (tag) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: !!proxy }); const page = await ctx.newPage(); page.errors = []; page.ext = [];
    page.on('pageerror', e => page.errors.push(e.message));
    await ctx.route(u => !u.href.startsWith(BASE) && !(LIVE && u.host === LIVE), route => { const u = route.request().url(); page.ext.push(u);
      if (u.includes('dictionaryapi')) return route.fulfill({ status: 200, body: '[]' });
      if (u.includes('tailwindcss')) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
      return route.abort(); });
    await ctx.addInitScript(() => localStorage.setItem('wordoInstructionsSeen', 'true'));
    return page; };
  const text = p => p.evaluate(() => document.body.innerText);
  const st = p => p.evaluate(() => JSON.parse(JSON.stringify({ gameId: state.gameId, me: state.playerId, gs: state.gameState, msg: state.message })));
  const until = async (p, fn, arg, ms = 8000) => { try { await p.waitForFunction(fn, arg, { timeout: ms }); return true; } catch (e) { return false; } };
  const guess = async (p, w) => { await p.fill('#currentGuess', w); await p.press('#currentGuess', 'Enter'); };

  const A = await mkPage('A'), B = await mkPage('B');
  await A.goto(BASE); await A.waitForSelector('#playerName');
  ok(/Play Now/.test(await text(A)), 'home screen renders from bundled language file');
  await A.fill('#playerName', 'Alice'); await A.click('button[onclick*="createGame()"]');
  ok(await until(A, () => state.gameId && state.gameState), 'A creates a game');
  const code = (await st(A)).gameId; ok(/^[A-Z2-9]{6}$/.test(code), 'code ' + code);
  ok(A.url().includes('?game=' + code), 'URL carries the code');

  await B.goto(BASE + '?game=' + code + '&lang=en'); await B.waitForSelector('#playerName');
  await B.fill('#playerName', 'Bob'); await B.click('button[onclick*="joinGame()"]');
  ok(await until(B, () => state.gameState && Object.keys(state.gameState.players).length === 2), 'B joins via invite link');
  ok(await until(A, () => state.gameState && Object.keys(state.gameState.players).length === 2), 'A sees B arrive (no refresh)');

  await A.waitForSelector('#myWord'); await A.fill('#myWord', 'stick'); await A.press('#myWord', 'Enter');
  await B.waitForSelector('#myWord'); await B.fill('#myWord', 'crane'); await B.press('#myWord', 'Enter');
  ok(await until(A, () => state.gameState.started) && await until(B, () => state.gameState.started), 'game starts for both');
  let sb = await st(B), sa = await st(A);
  ok(sb.gs.players[sa.me].word === '' && sa.gs.players[sb.me].word === '', 'neither browser holds the other word');
  ok(!JSON.stringify(sb).includes('STICK') && !JSON.stringify(sa).includes('CRANE'), 'opponent word absent from page state');
  ok(sa.gs.currentTurn === sa.me, 'A to move first');
  ok(!(await B.$('#currentGuess:not([disabled])')) || (await text(B)).match(/wait|turn/i), 'B is shown as waiting');

  if (LIVE) ok(await until(A, () => Backend.isLive()) && await until(B, () => Backend.isLive()), 'live updates connected in both browsers');
  await A.waitForSelector('#currentGuess'); await guess(A, 'ocean');
  ok(await until(A, () => state.gameState.players[state.playerId].guesses.length === 1), 'A guess recorded');
  sa = await st(A); ok(sa.gs.players[sa.me].guesses[0].matches === 4, 'A sees 4 matches');
  ok(await until(B, () => document.getElementById('banner').innerText.includes('OCEAN')), 'B gets the "opponent guessed" banner');
  ok(await until(B, (me) => state.gameState.currentTurn === state.playerId), 'turn passes to B');
  // notes
  await B.waitForSelector('#alphabet'); const letter = await B.$('#alphabet button, #alphabet [data-letter], #alphabet > *');
  if (letter) { await letter.click(); await sleep(400); sb = await st(B); ok(Object.values(sb.gs.players[sb.me].letterStates || {}).includes('excluded'), 'tapping a letter marks it', sb.gs.players[sb.me].letterStates);
    await sleep(3500); sb = await st(B); ok(Object.values(sb.gs.players[sb.me].letterStates || {}).includes('excluded'), 'note survives the next server refresh'); }
  await guess(B, 'mound'); ok(await until(A, () => state.gameState.currentTurn === state.playerId), 'turn back to A');
  // refresh mid-game
  await A.reload(); ok(await until(A, () => state.gameState && state.gameState.started && state.gameState.players[state.playerId].guesses.length === 1), 'A refreshes and is put back in the game');
  ok((await st(A)).me === sa.me, 'same player identity after refresh');
  await A.waitForSelector('#currentGuess'); await guess(A, 'plumb');
  ok(await until(B, () => state.gameState.currentTurn === state.playerId), 'B to move');
  await B.waitForSelector('#currentGuess'); await guess(B, 'stick');
  ok(await until(B, () => state.gameState.gameOver && state.gameState.players[state.playerId].won), 'B wins');
  ok(await until(A, () => state.gameState.gameOver), 'A sees the game end');
  ok(/lost|verloren|perdu/i.test(await text(A)) , 'A sees the losing banner');
  sa = await st(A); ok(sa.gs.players[sb.me].word === 'CRANE', 'A is shown B word after the end');
  const stats = p => p.evaluate(() => ({ s: loadStats(), h: loadGameHistory() }));
  let xa = await stats(A), xb = await stats(B);
  ok(xa.s.gamesPlayed === 1 && xa.s.gamesLost === 1 && xb.s.gamesWon === 1 && xb.h[0].theirWord === 'STICK' && xa.h[0].theirWord === 'CRANE', 'stats and history recorded once each', [xa, xb]);
  await sleep(3500); await A.reload(); await sleep(1500); xa = await stats(A); ok(xa.s.gamesPlayed === 1 && xa.h.length === 1, 'result not double-counted after refresh/polls', xa.s);
  // rematch: B starts one, A (who went home after reload) -- use B then a fresh look from A via old game
  await B.click('button[onclick*="startRematch()"]');
  ok(await until(B, (c) => state.gameId && state.gameId !== c && state.gameState, code), 'B starts a rematch');
  const code2 = (await st(B)).gameId;
  await A.goto(BASE + '?game=' + code2); await A.waitForSelector('#playerName'); await A.click('button[onclick*="joinGame()"]');
  ok(await until(A, () => state.gameState && Object.keys(state.gameState.players).length === 2), 'A joins the rematch');
  // third person on a full game
  const C = await mkPage('C'); await C.goto(BASE + '?game=' + code2); await C.waitForSelector('#playerName'); await C.fill('#playerName', 'Carol'); await C.click('button[onclick*="joinGame()"]');
  ok(await until(C, () => /full/i.test(state.message)), 'third player is told the game is full', await st(C));
  // solo still works, and nothing was fetched from Firebase
  const D = await mkPage('D'); await D.goto(BASE); await D.waitForSelector('#playerName'); await D.click('button[onclick*="startSinglePlayer"]');
  ok(await until(D, () => state.singlePlayer && state.singlePlayer.secretWord.length === 5), 'solo game starts');
  const solo = await D.evaluate(() => ({ word: state.singlePlayer.secretWord, daily: state.singlePlayer.isDailyWord, cached: loadCachedDaily('en'),
    local: getDailyWord((getWords() || []).filter(function(w) { return w.length === 5 && hasUniqueLetters(w); })) }));
  ok(solo.daily && solo.cached === solo.word, 'first solo game uses the daily word from the server', solo);
  ok(solo.local === solo.word, 'offline fallback would pick the same word', solo);
  await D.goto(BASE + '?lang=xx'); ok(await until(D, () => langData && currentLang), 'page loads with bundled data');
  const ext = [...A.ext, ...B.ext, ...C.ext, ...D.ext]; ok(!ext.some(u => /firebase|gstatic|cdnjs/.test(u)), 'no Firebase or cdnjs requests', ext.filter(u => /firebase|cdnjs/.test(u)));
  for (const [n, p] of [['A', A], ['B', B], ['C', C], ['D', D]]) ok(p.errors.length === 0, 'no page errors in ' + n, p.errors);
  for (const l of ['de', 'fr']) { const P = await mkPage(l); await P.addInitScript(x => localStorage.setItem('5letters_lang', x), l); await P.goto(BASE); ok(await until(P, (x) => langData && currentLang === x && langData.words.length > 100, l), l + ' language file loads'); }
  console.log(`\n${pass} passed, ${fail} failed`); await browser.close(); process.exit(fail ? 1 : 0);
})();
