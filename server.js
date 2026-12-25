const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');
const WORDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'words.json'), 'utf8'));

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

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const rooms = new Map(); // code -> room

function makeRoom(code, hostId, roomName) {
  return {
    code, hostId, name: roomName, createdAt: Date.now(),
    players: new Map(), // id -> {id,name,ws,isHost}
    game: { type: null, phase: 'lobby', word: null, imposterId: null, viewed: new Set(), remainingWords: shuffle(WORDS) }
  };
}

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

function listPlayers(room) {
  return [...room.players.values()].map(p => ({ id: p.id, name: p.name, isHost: p.id === room.hostId }));
}

function roomPublicState(room) {
  const g = room.game || {};
  return {
    type: g.type || null,
    phase: g.phase || 'lobby',
    viewedCount: g.viewed ? g.viewed.size : 0,
    playersCount: room.players.size
  };
}

function drawWord(room) {
  if (!room.game.remainingWords || room.game.remainingWords.length === 0) {
    room.game.remainingWords = shuffle(WORDS);
  }
  return room.game.remainingWords.pop();
}

function startImposter(room) {
  const ids = [...room.players.keys()];
  if (ids.length < 3) return { error: '????? 3 ?????? ??? ????? ???? ???? ?????????.' };
  const imposterId = ids[Math.floor(Math.random() * ids.length)];
  const word = drawWord(room);
  room.game.type = 'imposter';
  room.game.phase = 'reveal';
  room.game.word = word;
  room.game.imposterId = imposterId;
  room.game.viewed = new Set();
  room.game.startedAt = Date.now();

  for (const p of room.players.values()) {
    const isImp = p.id === imposterId;
    send(p.ws, {
      type: 'imposter_role',
      role: isImp ? 'imposter' : 'crew',
      word: isImp ? null : word,
      total: ids.length
    });
  }
  broadcast(room, { type: 'game_state', game: roomPublicState(room) });
  broadcast(room, { type: 'system', text: '???? ???? "?? ??????????". ?? ???? ???? ???? ?????.' });
  return { ok: true };
}

function endGame(room, announce) {
  room.game.type = null;
  room.game.phase = 'lobby';
  room.game.word = null;
  room.game.imposterId = null;
  room.game.viewed = new Set();
  broadcast(room, { type: 'game_state', game: roomPublicState(room) });
  if (announce) broadcast(room, { type: 'system', text: announce });
}

function leaveCurrentRoom(ws, notifySelf) {
  const code = ws.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  ws.roomCode = null;
  if (!room) return;
  const was = room.players.get(ws.id);
  room.players.delete(ws.id);
  if (room.game && room.game.viewed) room.game.viewed.delete(ws.id);

  if (room.players.size === 0) {
    rooms.delete(code);
  } else {
    if (room.hostId === ws.id) {
      const next = room.players.values().next().value;
      room.hostId = next.id; next.isHost = true;
      send(next.ws, { type: 'host_now', isHost: true });
      broadcast(room, { type: 'system', text: `${was ? was.name : '??????'} ????. ${next.name} ?? ?????? ????.` });
    } else {
      broadcast(room, { type: 'system', text: `${was ? was.name : '????'} ???? ??????.` });
    }
    // if imposter left mid game, end round gracefully
    if (room.game && room.game.type === 'imposter' && room.game.phase !== 'lobby') {
      if (was && was.id === room.game.imposterId) {
        broadcast(room, { type: 'imposter_answer', word: room.game.word, imposterName: was.name, reason: 'left' });
        endGame(room, '????? ?????? ??? ????????? ????.');
      } else if (room.players.size < 3) {
        endGame(room, '????? ?????? ???? ???? ?????? ??????.');
      } else {
        broadcast(room, { type: 'game_state', game: roomPublicState(room) });
      }
    }
    broadcast(room, { type: 'players', players: listPlayers(room) });
  }
  if (notifySelf) send(ws, { type: 'left' });
  broadcastRoomList();
}

const server = http.createServer((req, res) => {
  if (req.url === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ips: getLocalIPs(), port: Number(PORT) }));
    return;
  }
  if (req.url === '/api/words-count') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ count: WORDS.length }));
    return;
  }
  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const safe = path.normalize(urlPath).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(publicDir, safe);
  if (!filePath.startsWith(publicDir)) { res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };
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
  send(ws, { type: 'rooms', rooms: [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size })) });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'create_room') {
      const name = String(msg.name || '????').slice(0, 24).trim() || '????';
      const roomName = String(msg.roomName || '???? ???').slice(0, 30).trim() || '???? ???';
      let code; do { code = makeCode(); } while (rooms.has(code));
      const room = makeRoom(code, ws.id, roomName);
      room.players.set(ws.id, { id: ws.id, name, ws, isHost: true });
      rooms.set(code, room);
      ws.roomCode = code; ws.playerName = name;
      send(ws, { type: 'joined', code, roomName: room.name, isHost: true, players: listPlayers(room), selfId: ws.id, game: roomPublicState(room) });
      broadcastRoomList();
    }
    else if (msg.type === 'join_room') {
      const name = String(msg.name || '????').slice(0, 24).trim() || '????';
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) { send(ws, { type: 'error', message: '?????? ??? ??????. ???? ?? ?????.' }); return; }
      if (room.players.size >= 12) { send(ws, { type: 'error', message: '?????? ??????.' }); return; }
      leaveCurrentRoom(ws);
      room.players.set(ws.id, { id: ws.id, name, ws, isHost: false });
      ws.roomCode = code; ws.playerName = name;
      send(ws, { type: 'joined', code, roomName: room.name, isHost: false, players: listPlayers(room), selfId: ws.id, game: roomPublicState(room) });
      broadcast(room, { type: 'system', text: `${name} ???? ??????` }, ws.id);
      broadcast(room, { type: 'players', players: listPlayers(room) });
      // if game running, tell them to wait for next round
      if (room.game && room.game.type === 'imposter' && room.game.phase !== 'lobby') {
        send(ws, { type: 'system', text: '???? ???? ??????? ?????. ????? ?????? ???????.' });
        send(ws, { type: 'game_state', game: roomPublicState(room) });
      }
      broadcastRoomList();
    }
    else if (msg.type === 'chat') {
      const code = ws.roomCode; const room = rooms.get(code);
      if (!room) { send(ws, { type: 'error', message: '??? ???? ????.' }); return; }
      const text = String(msg.text || '').slice(0, 500).trim();
      if (!text) return;
      broadcast(room, { type: 'chat', from: ws.playerName || '????', fromId: ws.id, text, at: Date.now() });
    }
    else if (msg.type === 'leave_room') {
      leaveCurrentRoom(ws, true);
    }
    else if (msg.type === 'list_rooms') {
      send(ws, { type: 'rooms', rooms: [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size })) });
    }
    else if (msg.type === 'start_imposter') {
      const room = rooms.get(ws.roomCode);
      if (!room) { send(ws, { type: 'error', message: '??? ???? ????.' }); return; }
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: '??? ?????? ????? ??? ??????.' }); return; }
      const r = startImposter(room);
      if (r.error) send(ws, { type: 'error', message: r.error });
    }
    else if (msg.type === 'imposter_viewed') {
      const room = rooms.get(ws.roomCode);
      if (!room || room.game.type !== 'imposter') return;
      room.game.viewed.add(ws.id);
      broadcast(room, { type: 'game_state', game: roomPublicState(room) });
    }
    else if (msg.type === 'reveal_imposter') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: '??? ?????? ????? ??? ???????.' }); return; }
      if (room.game.type !== 'imposter' || !room.game.word) { send(ws, { type: 'error', message: '?? ???? ???? ?????.' }); return; }
      const imp = room.players.get(room.game.imposterId);
      room.game.phase = 'result';
      broadcast(room, { type: 'imposter_answer', word: room.game.word, imposterName: imp ? imp.name : '?' });
      broadcast(room, { type: 'game_state', game: roomPublicState(room) });
    }
    else if (msg.type === 'new_imposter_round') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: '??? ?????? ????? ??? ???? ?????.' }); return; }
      const r = startImposter(room);
      if (r.error) send(ws, { type: 'error', message: r.error });
    }
    else if (msg.type === 'end_game') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: '??? ?????? ????? ????? ??????.' }); return; }
      endGame(room, '?? ????? ??????. ???? ?????? ?????? ???? ????.');
    }
  });

  ws.on('close', () => { leaveCurrentRoom(ws); });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running:');
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const ip of getLocalIPs()) console.log(`  Network: http://${ip.address}:${PORT}  (${ip.name})`);
  console.log('\nLocal/LAN: share a Network URL on same Wi-Fi. Hosted: share your site URL.');
});
