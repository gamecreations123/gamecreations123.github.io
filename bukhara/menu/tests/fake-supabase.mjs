// TEST ONLY: a small stand-in for the Supabase services the app uses, so the full flow can run
// offline: REST (proxied to a real PostgREST on the real schema), password sign-in, Storage
// uploads (checked against the real storage RLS policies), Realtime (Phoenix protocol vsn 2.0.0),
// and the static site. Env: PGURL, PGRST, SITE (folder that holds menu/ and logo.jpg), JWT_SECRET.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { WebSocketServer } from 'ws';

const { PGURL, PGRST, SITE, JWT_SECRET } = process.env;
const PORT = Number(process.env.PORT || 54321);
const pool = new pg.Pool({ connectionString: PGURL });

const b64u = b => Buffer.from(b).toString('base64url');
const sign = claims => {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), p = b64u(JSON.stringify(claims));
  return `${h}.${p}.${crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url')}`;
};
const verify = t => {
  const [h, p, s] = String(t || '').split('.');
  if (!s || crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  const c = JSON.parse(Buffer.from(p, 'base64url'));
  return c.exp && c.exp < Date.now() / 1000 ? null : c;
};
export const ANON_KEY = sign({ role: 'anon', iss: 'local-test', exp: 4102444800 });
const bearer = req => verify((req.headers.authorization || '').replace(/^Bearer /, ''));

// Runs fn with the same role and JWT claims PostgREST would use, so RLS applies.
async function asUser(claims, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${claims?.role === 'authenticated' ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims || { role: 'anon' })]);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}

const body = req => new Promise(res => { const ch = []; req.on('data', d => ch.push(d)); req.on('end', () => res(Buffer.concat(ch))); });
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const files = new Map();  // uploaded photos, in memory
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

function session(u) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() };
  return { access_token: sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp }), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'rt-' + u.id, user };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/rest/v1/')) {  // → PostgREST
      const headers = {};
      for (const k of ['authorization', 'content-type', 'accept', 'prefer', 'range', 'accept-profile', 'content-profile', 'x-forwarded-for']) if (req.headers[k]) headers[k] = req.headers[k];
      headers['x-forwarded-for'] ||= req.socket.remoteAddress;
      const r = await fetch(PGRST + url.pathname.slice(8) + url.search, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : await body(req) });
      res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'connection'].includes(k))));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (url.pathname === '/auth/v1/token') {
      const b = JSON.parse(await body(req) || '{}');
      const q = url.searchParams.get('grant_type') === 'refresh_token'
        ? await pool.query('select id, email from auth.users where $1 = \'rt-\' || id', [b.refresh_token])
        : await pool.query('select id, email from auth.users where email = $1 and password = $2', [b.email, b.password]);
      if (!q.rows[0]) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return json(res, 200, session(q.rows[0]));
    }
    if (url.pathname === '/auth/v1/user') {
      const c = bearer(req);
      return c?.sub ? json(res, 200, session({ id: c.sub, email: c.email }).user) : json(res, 401, { msg: 'invalid JWT' });
    }
    if (url.pathname === '/auth/v1/logout') { res.writeHead(204); return res.end(); }
    let m = url.pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
    if (m) {
      const f = files.get(m[1] + '/' + m[2]);
      if (!f) return json(res, 404, { error: 'not_found' });
      res.writeHead(200, { 'content-type': f.type }); return res.end(f.data);
    }
    m = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (m && req.method === 'POST') {
      const data = await body(req);
      try {
        await asUser(bearer(req), c => c.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [m[1], m[2]]));
      } catch (e) { return json(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }); }
      files.set(m[1] + '/' + m[2], { data, type: req.headers['content-type'] });
      return json(res, 200, { Key: `${m[1]}/${m[2]}`, Id: crypto.randomUUID() });
    }
    if (url.pathname === '/menu/js/config.js') {  // points the app at this server
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(`window.BUKHARA = ${JSON.stringify({ SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: ANON_KEY,
        WHATSAPP: { 'san-juan': '18687874992', curepe: '18684743430', arima: '18687774992', 'broadway-arima': '18684774992' }, POLL_MS: 10 * 60 * 1000 })};`);
    }
    const file = path.join(SITE, decodeURIComponent(url.pathname).replace(/\/$/, '/index.html'));
    if (!file.startsWith(path.resolve(SITE)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e); json(res, 500, { error: String(e) }); }
});

// ---- Realtime
const wss = new WebSocketServer({ server, path: '/realtime/v1/websocket' });
const sockets = new Set();
wss.on('connection', (ws, req) => {
  const s = { ws, claims: verify(new URL(req.url, 'http://x').searchParams.get('apikey')), chans: new Map() };
  sockets.add(s);
  ws.on('close', () => sockets.delete(s));
  ws.on('message', raw => {
    const [joinRef, ref, topic, event, payload] = JSON.parse(raw);
    const reply = response => ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
    if (event === 'heartbeat') return reply({});
    if (event === 'access_token') { s.claims = verify(payload.access_token) || s.claims; return; }
    if (event === 'phx_leave') { s.chans.delete(topic); return reply({}); }
    if (event === 'phx_join') {
      if (payload.access_token) s.claims = verify(payload.access_token) || s.claims;
      const pgc = (payload.config?.postgres_changes || []).map((b, i) => ({ ...b, id: 1000 + i }));
      s.chans.set(topic, { joinRef, pgc });
      return reply({ postgres_changes: pgc });
    }
  });
});

const listener = new pg.Client({ connectionString: PGURL });
await listener.connect();
await listener.query('listen rt_broadcast');
await listener.query('listen rt_changes');
listener.on('notification', async n => {
  const m = JSON.parse(n.payload);
  for (const s of sockets) for (const [topic, ch] of s.chans) {
    if (n.channel === 'rt_broadcast' && topic === 'realtime:' + m.topic)
      s.ws.send(JSON.stringify([ch.joinRef, null, topic, 'broadcast', { type: 'broadcast', event: m.event, payload: m.payload }]));
    if (n.channel !== 'rt_changes') continue;
    const ids = ch.pgc.filter(b => b.schema === m.schema && b.table === m.table && ['*', m.type].includes(b.event)).map(b => b.id);
    if (!ids.length) continue;
    // Like Supabase: only deliver rows this subscriber is allowed to select.
    const visible = await asUser(s.claims, c => c.query(`select 1 from ${m.schema}.${m.table} where id = $1`, [m.record.id])).then(r => r.rowCount, () => 0);
    if (visible) s.ws.send(JSON.stringify([ch.joinRef, null, topic, 'postgres_changes', { ids, data: { ...m, commit_timestamp: new Date().toISOString(), columns: [], errors: null } }]));
  }
});

server.listen(PORT, '127.0.0.1', () => console.log('fake supabase on', PORT));
