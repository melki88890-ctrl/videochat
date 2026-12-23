const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { WebSocketServer } = require('ws');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS = path.join(DATA, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'charla.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass TEXT NOT NULL, avatar TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, text TEXT, file TEXT, kind TEXT, at INTEGER NOT NULL, seen INTEGER DEFAULT 0);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS admin_sessions(token TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS admin_log(id INTEGER PRIMARY KEY, admin_id INTEGER NOT NULL, a_id INTEGER NOT NULL, b_id INTEGER NOT NULL, at INTEGER NOT NULL);
`);
const q = (sql) => db.prepare(sql);

// El código vive solo en el servidor (variable ADMIN_CODE). Sin él, el modo admin queda apagado.
const ADMIN_CODE = process.env.ADMIN_CODE || '';
const hash = (s) => crypto.createHash('sha256').update(s).digest();

// Solo se aceptan formatos de foto y video que no pueden ejecutar código
const TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov'
};
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + '.' + TYPES[file.mimetype])
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => TYPES[file.mimetype] ? cb(null, true) : cb(new Error('Formato no permitido. Usa fotos o videos.'))
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, avatar: u.avatar ? '/avatar/' + u.avatar : null });
const getCookie = (req) => (/(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1];
const userFrom = (req) => {
  const t = getCookie(req);
  return t ? q('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=?').get(t) : undefined;
};
const auth = (req, res, next) => {
  req.user = userFrom(req);
  if (!req.user) return res.status(401).json({ error: 'Inicia sesión' });
  next();
};
const isAdmin = (req) => !!ADMIN_CODE && !!q('SELECT 1 FROM admin_sessions WHERE token=?').get(getCookie(req) || '');
const adminOnly = (req, res, next) => isAdmin(req) ? next() : res.status(403).json({ error: 'Solo para administradores' });
const startSession = (req, res, userId) => {
  const token = crypto.randomBytes(32).toString('hex');
  q('INSERT INTO sessions VALUES(?,?)').run(token, userId);
  res.cookie('sid', token, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 30 * 864e5 });
};

// Freno simple contra intentos de adivinar contraseñas
const hits = new Map();
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();
const limit = (req, res, next) => {
  const ip = (process.env.RENDER && req.headers['cf-connecting-ip']) || req.ip;
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  if (n > 40) return res.status(429).json({ error: 'Demasiados intentos, espera unos minutos' });
  next();
};

app.post('/api/register', limit, (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const name = String(req.body.name || '').trim().slice(0, 40);
  const password = String(req.body.password || '');
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) return res.status(400).json({ error: 'Usuario: 3 a 20 letras, números, punto o guion bajo' });
  if (password.length < 6) return res.status(400).json({ error: 'La contraseña necesita al menos 6 caracteres' });
  if (q('SELECT 1 FROM users WHERE username=?').get(username)) return res.status(409).json({ error: 'Ese usuario ya existe' });
  const r = q('INSERT INTO users(username,name,pass) VALUES(?,?,?)').run(username, name || username, bcrypt.hashSync(password, 10));
  startSession(req, res, Number(r.lastInsertRowid));
  res.json({ ok: true });
  broadcast({ type: 'users' });
});

app.post('/api/login', limit, (req, res) => {
  const u = q('SELECT * FROM users WHERE username=?').get(String(req.body.username || '').trim().toLowerCase());
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.pass)) return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  startSession(req, res, u.id);
  res.json({ ok: true });
});

app.post('/api/logout', auth, (req, res) => {
  q('DELETE FROM sessions WHERE token=?').run(getCookie(req));
  q('DELETE FROM admin_sessions WHERE token=?').run(getCookie(req));
  res.clearCookie('sid').json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ ...publicUser(req.user), admin: isAdmin(req) }));

// ---- Modo administrador ----
app.post('/api/admin/enter', auth, limit, (req, res) => {
  if (!ADMIN_CODE) return res.status(503).json({ error: 'El modo admin no está configurado' });
  if (!crypto.timingSafeEqual(hash(String(req.body.code || '')), hash(ADMIN_CODE))) return res.status(403).json({ error: 'Código incorrecto' });
  q('INSERT OR IGNORE INTO admin_sessions VALUES(?)').run(getCookie(req));
  res.json({ ok: true });
});
app.post('/api/admin/exit', auth, (req, res) => {
  q('DELETE FROM admin_sessions WHERE token=?').run(getCookie(req));
  res.json({ ok: true });
});
app.get('/api/admin/users', auth, adminOnly, (req, res) => res.json(q('SELECT * FROM users ORDER BY name').all().map(publicUser)));
app.get('/api/admin/users/:id/chats', auth, adminOnly, (req, res) => {
  const id = Number(req.params.id);
  const ids = q('SELECT DISTINCT CASE WHEN from_id=? THEN to_id ELSE from_id END other FROM messages WHERE from_id=? OR to_id=?').all(id, id, id);
  res.json(ids.map((r) => publicUser(q('SELECT * FROM users WHERE id=?').get(r.other))));
});
app.get('/api/admin/chat/:a/:b', auth, adminOnly, (req, res) => {
  const a = Number(req.params.a), b = Number(req.params.b);
  q('INSERT INTO admin_log(admin_id,a_id,b_id,at) VALUES(?,?,?,?)').run(req.user.id, a, b, Date.now());
  const rows = q('SELECT * FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id DESC LIMIT 500').all(a, b, b, a);
  res.json(rows.reverse().map(msgOut));
});
app.get('/api/admin/log', auth, adminOnly, (req, res) => res.json(
  q(`SELECT l.at, x.name admin, a.name a, b.name b FROM admin_log l
     JOIN users x ON x.id=l.admin_id JOIN users a ON a.id=l.a_id JOIN users b ON b.id=l.b_id ORDER BY l.id DESC LIMIT 100`).all()
));

app.post('/api/profile', auth, upload.single('avatar'), (req, res) => {
  const f = req.file;
  if (f && !f.mimetype.startsWith('image/')) { fs.unlinkSync(f.path); return res.status(400).json({ error: 'La foto de perfil debe ser una imagen' }); }
  const name = String(req.body.name || '').trim().slice(0, 40) || req.user.name;
  let avatar = req.user.avatar;
  if (f) avatar = f.filename;
  if (req.body.removeAvatar === '1') avatar = null;
  if (req.user.avatar && req.user.avatar !== avatar) fs.rm(path.join(UPLOADS, req.user.avatar), () => {});
  q('UPDATE users SET name=?, avatar=? WHERE id=?').run(name, avatar, req.user.id);
  res.json({ ok: true });
  broadcast({ type: 'users' });
});

app.get('/api/users', auth, (req, res) => {
  const me = req.user.id;
  const list = q('SELECT * FROM users WHERE id<>?').all(me).map((u) => {
    const last = q('SELECT text,kind,at FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id DESC LIMIT 1').get(me, u.id, u.id, me);
    const unread = q('SELECT COUNT(*) n FROM messages WHERE from_id=? AND to_id=? AND seen=0').get(u.id, me).n;
    return { ...publicUser(u), online: online.has(u.id), last: last || null, unread };
  });
  list.sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0) || a.name.localeCompare(b.name));
  res.json(list);
});

const msgOut = (m) => ({ id: m.id, from: m.from_id, to: m.to_id, text: m.text, file: m.file ? '/media/' + m.file : null, kind: m.kind, at: m.at });

app.get('/api/messages/:id', auth, (req, res) => {
  const other = Number(req.params.id), me = req.user.id;
  q('UPDATE messages SET seen=1 WHERE from_id=? AND to_id=?').run(other, me);
  const rows = q('SELECT * FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id DESC LIMIT 200').all(me, other, other, me);
  res.json(rows.reverse().map(msgOut));
});

app.post('/api/messages/:id', auth, upload.single('file'), (req, res) => {
  const to = Number(req.params.id), me = req.user.id;
  const text = String(req.body?.text || '').trim().slice(0, 4000);
  const f = req.file;
  if (to === me || !q('SELECT 1 FROM users WHERE id=?').get(to) || (!text && !f)) {
    if (f) fs.unlinkSync(f.path);
    return res.status(400).json({ error: 'Mensaje no válido' });
  }
  const kind = f ? f.mimetype.split('/')[0] : null;
  const r = q('INSERT INTO messages(from_id,to_id,text,file,kind,at) VALUES(?,?,?,?,?,?)').run(me, to, text || null, f?.filename || null, kind, Date.now());
  const msg = msgOut(q('SELECT * FROM messages WHERE id=?').get(r.lastInsertRowid));
  send(me, { type: 'message', msg });
  send(to, { type: 'message', msg });
  res.json(msg);
});

// Las fotos y videos de un chat solo los abren sus dos participantes y los administradores
app.get('/media/:file', auth, (req, res) => {
  const m = isAdmin(req)
    ? q('SELECT file FROM messages WHERE file=?').get(req.params.file)
    : q('SELECT file FROM messages WHERE file=? AND (from_id=? OR to_id=?)').get(req.params.file, req.user.id, req.user.id);
  if (!m) return res.sendStatus(404);
  res.sendFile(m.file, { root: UPLOADS });
});
app.get('/avatar/:file', auth, (req, res) => {
  const u = q('SELECT avatar FROM users WHERE avatar=?').get(req.params.file);
  if (!u) return res.sendStatus(404);
  res.sendFile(u.avatar, { root: UPLOADS });
});

app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => {
  res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo pesa más de 50 MB' : err.message });
});

// ---- Tiempo real y señalización de llamadas ----
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
const online = new Map(); // userId -> Set de conexiones
const calls = new Map();  // callId -> { from, to, fromWs, toWs }

const tx = (ws, data) => ws.readyState === 1 && ws.send(JSON.stringify(data));
function send(userId, data) { for (const ws of online.get(userId) || []) tx(ws, data); }
function broadcast(data) { for (const id of online.keys()) send(id, data); }

server.on('upgrade', (req, socket, head) => {
  let sameOrigin = false;
  try { sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch {}
  const user = sameOrigin && userFrom(req);
  if (!user) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => { ws.user = user; wss.emit('connection', ws); });
});

function endCall(callId, except) {
  const c = calls.get(callId);
  if (!c) return;
  calls.delete(callId);
  const data = { type: 'call-end', callId };
  for (const [uid, sock] of [[c.from, c.fromWs], [c.to, c.toWs]]) {
    if (sock) { if (sock !== except) tx(sock, data); }
    else send(uid, data);
  }
}
const busy = (uid) => [...calls.values()].some((c) => c.from === uid || c.to === uid);

wss.on('connection', (ws) => {
  const me = ws.user.id;
  if (!online.has(me)) online.set(me, new Set());
  online.get(me).add(ws);
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  broadcast({ type: 'users' });

  ws.on('message', (raw) => {
    let d;
    try { d = JSON.parse(raw); } catch { return; }
    if (!d) return;
    if (d.type === 'call-offer') {
      const to = Number(d.to), callId = String(d.callId);
      if (to === me || calls.has(callId)) return;
      if (!online.has(to)) return tx(ws, { type: 'call-end', callId, reason: 'No está en línea' });
      if (busy(to) || busy(me)) return tx(ws, { type: 'call-end', callId, reason: 'Está en otra llamada' });
      calls.set(callId, { from: me, to, fromWs: ws, toWs: null });
      return send(to, { type: 'call-offer', callId, from: me, video: !!d.video, sdp: d.sdp });
    }
    const c = calls.get(d.callId);
    if (!c || (me !== c.from && me !== c.to)) return;
    if (d.type === 'call-answer' && me === c.to && !c.toWs) {
      c.toWs = ws;
      tx(c.fromWs, { type: 'call-answer', callId: d.callId, sdp: d.sdp });
      for (const other of online.get(me)) if (other !== ws) tx(other, { type: 'call-end', callId: d.callId });
    } else if (d.type === 'ice') {
      if (ws === c.fromWs) { c.toWs ? tx(c.toWs, d) : send(c.to, d); }
      else tx(c.fromWs, d);
    } else if (d.type === 'call-end') endCall(d.callId, ws);
  });

  ws.on('close', () => {
    const set = online.get(me);
    set.delete(ws);
    if (!set.size) online.delete(me);
    for (const [id, c] of calls) if (c.fromWs === ws || c.toWs === ws || (c.to === me && !online.has(me))) endCall(id, ws);
    broadcast({ type: 'users' });
  });
});
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
}, 30000).unref();

server.listen(PORT, () => console.log('Charla lista en http://localhost:' + PORT));
