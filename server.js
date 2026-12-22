const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });
app.use(express.static(__dirname + '/public'));

let queue = [];                 // esperando pareja
const partner = new Map();      // id -> id de la pareja
const reports = new Map();      // ip -> Set de ips que la reportaron
const banned = new Set();       // en memoria: se borra al reiniciar
const BAN_AT = 3;

// En Render la IP real llega en cf-connecting-ip; fuera de Render no se confía en cabeceras
const ip = s => (process.env.RENDER && s.handshake.headers['cf-connecting-ip']) || s.handshake.address;

function leave(socket) {
  queue = queue.filter(id => id !== socket.id);
  const other = partner.get(socket.id);
  if (!other) return;
  partner.delete(socket.id);
  partner.delete(other);
  io.to(other).emit('partner-left');
}

function find(socket) {
  leave(socket);
  const i = queue.findIndex(id => {
    const s = io.sockets.sockets.get(id);
    // no emparejar con alguien a quien reportaste (o que te reportó)
    return s && !reports.get(ip(s))?.has(ip(socket)) && !reports.get(ip(socket))?.has(ip(s));
  });
  if (i === -1) return queue.push(socket.id);
  const [other] = queue.splice(i, 1);
  partner.set(socket.id, other);
  partner.set(other, socket.id);
  socket.emit('matched', { initiator: true });
  io.to(other).emit('matched', { initiator: false });
}

io.use((socket, next) => banned.has(ip(socket)) ? next(new Error('banned')) : next());

io.on('connection', socket => {
  const relay = (event, data) => {
    const other = partner.get(socket.id);
    if (other) io.to(other).emit(event, data);
  };
  socket.on('find', () => find(socket));
  socket.on('stop', () => leave(socket));
  socket.on('signal', data => relay('signal', data));
  socket.on('game', m => {
    if (m === 'new' || (Number.isInteger(m) && m >= 0 && m < 9)) relay('game', m);
  });
  socket.on('chat', text => {
    if (typeof text === 'string') relay('chat', text.slice(0, 500));
  });
  socket.on('report', () => {
    const other = io.sockets.sockets.get(partner.get(socket.id));
    if (!other) return;
    const set = reports.get(ip(other)) || new Set();
    set.add(ip(socket));
    reports.set(ip(other), set);
    console.log(`Reporte contra ${ip(other)} (${set.size})`);
    leave(socket);
    if (set.size >= BAN_AT) { banned.add(ip(other)); other.disconnect(true); }
  });
  socket.on('disconnect', () => leave(socket));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
