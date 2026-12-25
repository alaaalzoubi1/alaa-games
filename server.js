const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push({ name, address: net.address });
    }
  }
  return ips;
}

function makeCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

const rooms = new Map(); // code -> { code, hostId, name, createdAt, players: Map(id,{id,name,ws,isHost}) }

function broadcastRoomList() {
  const list = [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size }));
  const msg = JSON.stringify({ type: 'rooms', rooms: list });
  wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(msg); });
}

function send(ws, obj) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); }

function broadcast(room, obj, exceptId) {
  const msg = JSON.stringify(obj);
  for (const p of room.players.values()) {
    if (exceptId && p.id === exceptId) continue;
    if (p.ws.readyState === WebSocket.OPEN) p.ws.send(msg);
  }
}

const server = http.createServer((req, res) => {
  if (req.url === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ips: getLocalIPs(), port: Number(PORT) }));
    return;
  }
  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const safe = path.normalize(urlPath).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(publicDir, safe);
  if (!filePath.startsWith(publicDir)) { res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });
let nextId = 1;

wss.on('connection', (ws) => {
  ws.id = String(nextId++);
  ws.roomCode = null;
  ws.playerName = null;

  send(ws, { type: 'hello', id: ws.id, ips: getLocalIPs(), port: Number(PORT) });
  // send room list
  send(ws, { type: 'rooms', rooms: [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size })) });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'create_room') {
      const name = String(msg.name || 'لاعب').slice(0, 24).trim() || 'لاعب';
      const roomName = String(msg.roomName || 'غرفة لعب').slice(0, 30).trim() || 'غرفة لعب';
      let code; do { code = makeCode(); } while (rooms.has(code));
      const room = { code, hostId: ws.id, name: roomName, createdAt: Date.now(), players: new Map() };
      room.players.set(ws.id, { id: ws.id, name, ws, isHost: true });
      rooms.set(code, room);
      ws.roomCode = code; ws.playerName = name;
      send(ws, { type: 'joined', code, roomName: room.name, isHost: true, players: listPlayers(room), selfId: ws.id });
      broadcastRoomList();
    }
    else if (msg.type === 'join_room') {
      const name = String(msg.name || 'لاعب').slice(0, 24).trim() || 'لاعب';
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) { send(ws, { type: 'error', message: 'الغرفة غير موجودة. تأكد من الكود.' }); return; }
      if (room.players.size >= 12) { send(ws, { type: 'error', message: 'الغرفة ممتلئة.' }); return; }
      // leave previous
      leaveCurrentRoom(ws);
      room.players.set(ws.id, { id: ws.id, name, ws, isHost: false });
      ws.roomCode = code; ws.playerName = name;
      send(ws, { type: 'joined', code, roomName: room.name, isHost: false, players: listPlayers(room), selfId: ws.id });
      broadcast(room, { type: 'system', text: `${name} انضم للغرفة` }, ws.id);
      broadcast(room, { type: 'players', players: listPlayers(room) });
      broadcastRoomList();
    }
    else if (msg.type === 'chat') {
      const code = ws.roomCode; const room = rooms.get(code);
      if (!room) { send(ws, { type: 'error', message: 'لست داخل غرفة.' }); return; }
      const text = String(msg.text || '').slice(0, 500).trim();
      if (!text) return;
      broadcast(room, { type: 'chat', from: ws.playerName || 'لاعب', fromId: ws.id, text, at: Date.now() });
    }
    else if (msg.type === 'leave_room') {
      leaveCurrentRoom(ws, true);
    }
    else if (msg.type === 'list_rooms') {
      send(ws, { type: 'rooms', rooms: [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size })) });
    }
  });

  ws.on('close', () => { leaveCurrentRoom(ws); });
});

function listPlayers(room) {
  return [...room.players.values()].map(p => ({ id: p.id, name: p.name, isHost: p.id === room.hostId }));
}

function leaveCurrentRoom(ws, notifySelf) {
  const code = ws.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  ws.roomCode = null;
  if (!room) return;
  const was = room.players.get(ws.id);
  room.players.delete(ws.id);
  if (room.players.size === 0) {
    rooms.delete(code);
  } else if (room.hostId === ws.id) {
    // assign new host
    const next = room.players.values().next().value;
    room.hostId = next.id; next.isHost = true;
    broadcast(room, { type: 'system', text: `${was ? was.name : 'المضيف'} غادر. ${next.name} هو المضيف الآن.` });
    broadcast(room, { type: 'players', players: listPlayers(room) });
    // notify new host
    send(next.ws, { type: 'host_now', isHost: true });
  } else {
    broadcast(room, { type: 'system', text: `${was ? was.name : 'لاعب'} غادر الغرفة.` });
    broadcast(room, { type: 'players', players: listPlayers(room) });
  }
  if (notifySelf) send(ws, { type: 'left' });
  broadcastRoomList();
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running:');
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const ip of getLocalIPs()) console.log(`  Network: http://${ip.address}:${PORT}  (${ip.name})`);
  console.log('\nافتح هذا العنوان من الأجهزة المتصلة بنفس الشبكة/الهوتسبوت.');
});

