const $ = (id) => document.getElementById(id);
let me, users = [], peer = null, ws, registering = false, call = null;

async function api(url, opts = {}) {
  if (opts.json) { opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.json) }; }
  const r = await fetch(url, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Algo salió mal');
  return d;
}
function toast(t) {
  $('toast').textContent = t; $('toast').classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').classList.add('hidden'), 3500);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function avatar(u) {
  const a = el('div', 'av' + (u.online ? ' on' : ''));
  if (u.avatar) { const i = el('img'); i.src = u.avatar; i.alt = ''; a.append(i); }
  else a.textContent = u.name[0].toUpperCase();
  return a;
}

// ---- Cuenta ----
$('switch').onclick = () => {
  registering = !registering;
  for (const id of ['name', 'photoRow']) $(id).classList.toggle('hidden', !registering);
  $('authBtn').textContent = registering ? 'Crear cuenta' : 'Entrar';
  $('switch').textContent = registering ? 'Ya tengo cuenta' : 'Crear una cuenta nueva';
  $('authError').textContent = '';
};
$('authForm').onsubmit = async (e) => {
  e.preventDefault();
  $('authBtn').disabled = true;
  try {
    await api(registering ? '/api/register' : '/api/login', { json: { username: $('username').value, password: $('password').value, name: $('name').value } });
    if (registering && $('photo').files[0]) {
      const f = new FormData(); f.append('avatar', $('photo').files[0]);
      await api('/api/profile', { method: 'POST', body: f }).catch((err) => toast(err.message));
    }
    await start();
  } catch (err) { $('authError').textContent = err.message; }
  $('authBtn').disabled = false;
};

async function start() {
  me = await api('/api/me');
  $('auth').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('meBtn').replaceChildren(avatar(me));
  connect();
  await loadUsers();
}

const openSettings = () => { $('adminCode').value = ''; showAdminRow(); $('pName').value = me.name; $('pPhoto').value = ''; $('pRemove').checked = false; $('pError').textContent = ''; $('profile').showModal(); };
$('meBtn').onclick = $('settingsBtn').onclick = openSettings;
$('pClose').onclick = () => $('profile').close();
$('profileForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData();
  f.append('name', $('pName').value);
  f.append('removeAvatar', $('pRemove').checked ? '1' : '0');
  if ($('pPhoto').files[0]) f.append('avatar', $('pPhoto').files[0]);
  try {
    await api('/api/profile', { method: 'POST', body: f });
    me = await api('/api/me');
    $('meBtn').replaceChildren(avatar(me));
    $('profile').close();
  } catch (err) { $('pError').textContent = err.message; }
};
$('logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); location.reload(); };

// ---- Contactos y mensajes ----
async function loadUsers() {
  users = await api('/api/users');
  renderUsers();
  if (peer) { peer = users.find((u) => u.id === peer.id) || peer; renderPeer(); }
}
function renderUsers() {
  const s = $('search').value.toLowerCase();
  const items = users.filter((u) => (u.name + ' ' + u.username).toLowerCase().includes(s)).map((u) => {
    const li = el('li', peer?.id === u.id ? 'active' : '');
    const t = el('div', 'txt');
    const preview = !u.last ? '@' + u.username : u.last.text || (u.last.kind === 'video' ? '🎬 Video' : '📷 Foto');
    t.append(el('strong', '', u.name), el('small', '', preview));
    li.append(avatar(u), t);
    if (u.unread) li.append(el('span', 'badge', u.unread));
    li.onclick = () => openChat(u);
    return li;
  });
  $('users').replaceChildren(...(items.length ? items : [el('li', '', 'Aún no hay nadie más. Invita a alguien a crear su cuenta.')]));
}
$('search').oninput = renderUsers;
function renderPeer() {
  const t = el('div');
  t.append(el('strong', '', peer.name), el('br'), el('small', '', peer.online ? 'En línea' : 'Desconectado'));
  $('peer').replaceChildren(avatar(peer), t);
}
async function openChat(u) {
  peer = u;
  $('app').classList.add('open');
  $('empty').classList.add('hidden');
  $('conv').classList.remove('hidden');
  $('messages').replaceChildren();
  renderPeer();
  const list = await api('/api/messages/' + u.id);
  if (peer.id !== u.id) return;
  $('messages').replaceChildren();
  list.forEach((m) => addMessage(m));
  loadUsers();
}
$('back').onclick = () => { $('app').classList.remove('open'); peer = null; renderUsers(); };
function addMessage(m, box = $('messages'), mineId = me.id, author) {
  if (box.querySelector(`[data-id="${m.id}"]`)) return;
  const d = el('div', 'msg' + (m.from === mineId ? ' mine' : ''));
  d.dataset.id = m.id;
  if (author) d.append(el('strong', '', author));
  const down = () => (box.scrollTop = box.scrollHeight);
  if (m.file) {
    const media = el(m.kind === 'video' ? 'video' : 'img');
    if (m.kind === 'video') { media.controls = true; media.playsInline = true; media.onloadedmetadata = down; }
    else { media.onload = down; media.alt = 'Foto'; }
    media.src = m.file;
    d.append(media);
  }
  if (m.text) d.append(el('div', '', m.text));
  d.append(el('time', '', new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
  box.append(d);
  down();
}
async function sendMessage(body) {
  if (!peer) return false;
  try { addMessage(await api('/api/messages/' + peer.id, { method: 'POST', body })); return true; }
  catch (err) { toast(err.message); return false; }
}
$('composer').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text) return;
  $('text').value = '';
  const f = new FormData(); f.append('text', text);
  if (!(await sendMessage(f))) $('text').value = text;
};
$('file').onchange = async () => {
  const file = $('file').files[0];
  if (!file) return;
  const f = new FormData(); f.append('file', file);
  toast('Enviando…');
  if (await sendMessage(f)) $('toast').classList.add('hidden');
  $('file').value = '';
};

// ---- Conexión en tiempo real ----
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws.onopen = () => { loadUsers(); if (peer) openChat(peer); };
  ws.onclose = () => { closeCall(); setTimeout(connect, 2000); };
  ws.onmessage = async (e) => {
    const d = JSON.parse(e.data);
    if (d.type === 'users') loadUsers();
    else if (d.type === 'message') {
      const other = d.msg.from === me.id ? d.msg.to : d.msg.from;
      if (peer?.id === other) { addMessage(d.msg); if (d.msg.from === other) await api('/api/messages/' + other); }
      else if (d.msg.from !== me.id) toast('Nuevo mensaje de ' + (users.find((u) => u.id === other)?.name || 'alguien'));
      loadUsers();
    } else if (d.type === 'call-offer') incoming(d);
    else if (call && d.callId === call.id) {
      if (d.type === 'call-answer') { await call.pc.setRemoteDescription(d.sdp); flushIce(); }
      else if (d.type === 'ice') { call.ice.push(d.candidate); flushIce(); }
      else if (d.type === 'call-end') { if (d.reason) toast(d.reason); closeCall(); }
    }
  };
}
const signal = (d) => ws.readyState === 1 && ws.send(JSON.stringify(d));

// ---- Llamadas (WebRTC) ----
function flushIce() {
  if (!call?.pc?.remoteDescription) return;
  while (call.ice.length) call.pc.addIceCandidate(call.ice.shift()).catch(() => {});
}
function showCall(name, state, ringing) {
  $('call').classList.remove('hidden');
  $('callName').textContent = name;
  $('callState').textContent = state;
  $('accept').classList.toggle('hidden', !ringing);
  $('local').classList.toggle('hidden', !call.video);
  $('cam').classList.toggle('hidden', !call.video);
  $('mute').textContent = 'Silenciar';
}
async function setupPeer(c) {
  if (!navigator.mediaDevices) throw new Error('Las llamadas necesitan HTTPS (o localhost)');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: c.video });
  if (call !== c) { stream.getTracks().forEach((t) => t.stop()); throw new Error('cancelada'); }
  c.stream = stream;
  $('local').srcObject = stream;
  c.pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  stream.getTracks().forEach((t) => c.pc.addTrack(t, stream));
  c.pc.ontrack = (e) => ($('remote').srcObject = e.streams[0]);
  c.pc.onicecandidate = (e) => e.candidate && signal({ type: 'ice', callId: c.id, candidate: e.candidate });
  c.pc.onconnectionstatechange = () => {
    if (call !== c) return;
    if (c.pc.connectionState === 'connected') $('callState').textContent = 'En llamada';
    if (c.pc.connectionState === 'failed') { toast('No se pudo conectar la llamada'); hangUp(); }
  };
}
async function startCall(video) {
  if (!peer || call) return;
  const c = (call = { id: Date.now().toString(36) + Math.random().toString(36).slice(2), video, ice: [] });
  const to = peer.id;
  showCall(peer.name, 'Llamando…', false);
  try {
    await setupPeer(c);
    await c.pc.setLocalDescription(await c.pc.createOffer());
    signal({ type: 'call-offer', callId: c.id, to, video, sdp: c.pc.localDescription });
  } catch (err) { callError(c, err); }
}
function incoming(d) {
  if (call) return; // ya hay una llamada en esta pestaña
  call = { id: d.callId, video: d.video, offer: d.sdp, ice: [] };
  showCall(users.find((u) => u.id === d.from)?.name || 'Alguien', d.video ? 'Videollamada entrante' : 'Llamada entrante', true);
}
$('accept').onclick = async () => {
  const c = call;
  $('accept').classList.add('hidden');
  $('callState').textContent = 'Conectando…';
  try {
    await setupPeer(c);
    await c.pc.setRemoteDescription(c.offer);
    await c.pc.setLocalDescription(await c.pc.createAnswer());
    signal({ type: 'call-answer', callId: c.id, sdp: c.pc.localDescription });
    flushIce();
  } catch (err) { callError(c, err); }
};
function callError(c, err) {
  if (call !== c) return;
  toast(err.name === 'NotAllowedError' ? 'Permite el micrófono y la cámara para llamar' : err.name === 'NotFoundError' ? 'No se encontró micrófono o cámara' : err.message);
  hangUp();
}
function closeCall() {
  if (!call) return;
  call.stream?.getTracks().forEach((t) => t.stop());
  call.pc?.close();
  call = null;
  $('remote').srcObject = $('local').srcObject = null;
  $('call').classList.add('hidden');
}
function hangUp() { if (call) signal({ type: 'call-end', callId: call.id }); closeCall(); }
$('hang').onclick = hangUp;
$('audioCall').onclick = () => startCall(false);
$('videoCall').onclick = () => startCall(true);
$('mute').onclick = () => {
  const t = call?.stream?.getAudioTracks()[0];
  if (t) { t.enabled = !t.enabled; $('mute').textContent = t.enabled ? 'Silenciar' : 'Activar micro'; }
};
$('cam').onclick = () => { const t = call?.stream?.getVideoTracks()[0]; if (t) t.enabled = !t.enabled; };

start().catch(() => $('auth').classList.remove('hidden'));

// ---- Modo administrador ----
let adminPeople = [];
function showAdminRow() {
  $('codeRow').classList.toggle('hidden', me.admin);
  $('adminRow').classList.toggle('hidden', !me.admin);
}
async function enterAdmin() {
  try {
    await api('/api/admin/enter', { json: { code: $('adminCode').value } });
    me.admin = true; showAdminRow(); openAdmin();
  } catch (err) { $('pError').textContent = err.message; }
}
$('adminEnter').onclick = enterAdmin;
$('adminCode').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); enterAdmin(); } };
$('adminExit').onclick = async () => {
  await api('/api/admin/exit', { method: 'POST' });
  me.admin = false; showAdminRow(); $('adminBody').replaceChildren();
};
function personRow(u, onclick) {
  const li = el('li'), t = el('div', 'txt');
  t.append(el('strong', '', u.name), el('small', '', '@' + u.username));
  li.append(avatar(u), t);
  li.onclick = onclick;
  return li;
}
let adminGo = null; // vuelve a la pantalla anterior del panel
function adminScreen(title, back, search, nodes) {
  adminGo = back;
  $('adminTitle').textContent = title;
  $('adminSearch').classList.toggle('hidden', !search);
  $('adminBody').replaceChildren(...nodes);
}
const adminFail = (err) => toast(err.message);
async function openAdmin() {
  $('profile').close();
  $('admin').classList.remove('hidden');
  $('adminSearch').value = '';
  try { adminPeople = await api('/api/admin/users'); listPeople(); } catch (err) { adminFail(err); }
}
function listPeople() {
  const s = $('adminSearch').value.toLowerCase();
  const found = adminPeople.filter((u) => (u.name + ' ' + u.username).toLowerCase().includes(s));
  adminScreen('Panel de admin', null, true, found.length ? found.map((u) => personRow(u, () => listChats(u))) : [el('p', '', 'No se encontró a nadie')]);
}
async function listChats(u) {
  try {
    const others = await api('/api/admin/users/' + u.id + '/chats');
    adminScreen('Chats de ' + u.name, listPeople, false, others.length ? others.map((o) => personRow(o, () => viewChat(u, o))) : [el('p', '', 'No tiene chats todavía')]);
  } catch (err) { adminFail(err); }
}
async function viewChat(a, b) {
  try {
    const list = await api('/api/admin/chat/' + a.id + '/' + b.id);
    adminScreen(a.name + ' y ' + b.name, () => listChats(a), false, []);
    list.forEach((m) => addMessage(m, $('adminBody'), a.id, m.from === a.id ? a.name : b.name));
  } catch (err) { adminFail(err); }
}
$('adminSearch').oninput = listPeople;
$('adminLog').onclick = async () => {
  try {
    const log = await api('/api/admin/log');
    adminScreen('Registro de accesos', listPeople, false, log.length
      ? log.map((l) => el('p', '', `${new Date(l.at).toLocaleString()}: ${l.admin} vio el chat de ${l.a} y ${l.b}`))
      : [el('p', '', 'Sin accesos todavía')]);
  } catch (err) { adminFail(err); }
};
$('adminBack').onclick = () => (adminGo ? adminGo() : $('admin').classList.add('hidden'));
