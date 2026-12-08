// Test-only stand-in for Supabase's gateway: static files + /rest/v1 -> PostgREST + a tiny /auth/v1 for password login.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const [,, ROOT, PORT, PGRST, SECRET] = process.argv;
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const jwt = (claims) => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(claims); return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`; };
const USERS = { 'owner@salon.test': ['pw-owner-1', '11111111-1111-1111-1111-111111111111'], 'stranger@x.test': ['pw-stranger', '22222222-2222-2222-2222-222222222222'] };
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const cfg = `export const SUPABASE_URL = 'http://localhost:${PORT}'; export const SUPABASE_ANON_KEY = '${jwt({ role: 'anon', iss: 'supabase', exp: 4102444800 })}';`;
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/rest/v1/')) {
    const up = http.request({ host: '127.0.0.1', port: PGRST, method: req.method, path: u.pathname.slice(8) + u.search, headers: { ...req.headers, host: '127.0.0.1' } },
      (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); }); return req.pipe(up);
  }
  if (u.pathname === '/auth/v1/token') { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => {
    const { email, password } = JSON.parse(d || '{}'); const us = USERS[email];
    if (!us || us[0] !== password) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":"invalid_grant","error_description":"Invalid login credentials"}'); }
    const user = { id: us[1], aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ access_token: jwt({ sub: us[1], role: 'authenticated', aud: 'authenticated', exp: exp() }), token_type: 'bearer', expires_in: 3600, expires_at: exp(), refresh_token: 'r', user })); }); return; }
  if (u.pathname.startsWith('/auth/v1/')) { res.writeHead(204); return res.end(); }
  if (u.pathname === '/salon/config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(cfg); }
  let f = path.join(ROOT, decodeURIComponent(u.pathname)); if (f.endsWith('/')) f += 'index.html';
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(+PORT, () => console.log('shim up'));
