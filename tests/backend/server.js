// Test stand-in for a Supabase project: static files + fake anonymous auth +
// /rest/v1 proxied to a local PostgREST. No realtime (so polling is exercised).
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const jwt = require('jsonwebtoken'); const { Client } = require('pg');
const SECRET = 'test-secret-test-secret-test-secret-1234', ROOT = path.resolve(__dirname, '../..'), PORT = 54330, PGRST = 54331;
const db = new Client({ host: '127.0.0.1', port: 54329, user: 'postgres', database: 't' }); db.connect();
const anonKey = jwt.sign({ role: 'anon' }, SECRET);
fs.writeFileSync(__dirname + '/anon.key', anonKey);
const session = id => { const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id, aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  return { access_token: jwt.sign({ sub: id, role: 'authenticated', aud: 'authenticated', exp, is_anonymous: true }, SECRET), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r-' + id, user }; };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let body = ''; for await (const c of req) body += c;
  if (u.pathname.startsWith('/auth/v1/')) {
    const send = (code, o) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/auth/v1/signup') { const id = crypto.randomUUID(); await db.query('insert into auth.users values ($1)', [id]); return send(200, session(id)); }
    if (u.pathname === '/auth/v1/token') { const id = (JSON.parse(body || '{}').refresh_token || '').slice(2); return send(200, session(id)); }
    if (u.pathname === '/auth/v1/user') { try { const c = jwt.verify((req.headers.authorization || '').slice(7), SECRET); return send(200, session(c.sub).user); } catch (e) { return send(401, { message: 'bad jwt' }); } }
    return send(404, {});
  }
  if (u.pathname.startsWith('/rest/v1/')) {
    const headers = { ...req.headers }; delete headers.host; delete headers['content-length'];
    const r = await fetch('http://127.0.0.1:' + PGRST + u.pathname.slice(8) + u.search, { method: req.method, headers, body: body || undefined });
    const text = await r.text(); res.writeHead(r.status, { ...cors, 'content-type': r.headers.get('content-type') || 'application/json' }); return res.end(text);
  }
  if (u.pathname === '/config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(`var APP_CONFIG={supabaseUrl:'http://127.0.0.1:${PORT}',supabaseAnonKey:'${anonKey}'};`); }
  const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
}).listen(PORT, () => console.log('up'));
