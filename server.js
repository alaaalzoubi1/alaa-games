const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');

// Shared word list used by BOTH "من الإمبوستر؟" and "ارسم وخمّن".
// Edit words.json (one word or short phrase per string) to add/update words.
let WORDS = [];
try {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'words.json'), 'utf8'));
  WORDS = [...new Set((Array.isArray(raw) ? raw : []).map(w => String(w).trim()).filter(Boolean))];
} catch (e) {
  console.error('Failed to load words.json:', e.message);
}
if (WORDS.length < 10) WORDS = ['شمس', 'قمر', 'بحر', 'جبل', 'شجرة', 'تفاحة', 'سيارة', 'طائرة', 'كتاب', 'قلم'];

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

const rooms = new Map();

function makeDrawState() {
  return {
    active: false,
    phase: 'idle', // idle | choosing | drawing | turn_end | finished
    turnSeconds: 60,
    targetPoints: 80,
    pointsMode: 'classic13',
    order: [],
    turnIndex: 0,
    round: 1,
    turnSerial: 0,
    drawerId: null,
    wordChoices: [],
    word: null,
    revealed: [],
    guessed: [],
    scores: {},
    turnEarned: {},
    drawerTotals: {},
    streaks: {},
    lastGuessTurn: {},
    strokes: [],
    strokeById: Object.create(null),
    drawerBonusGiven: false,
    lastSummary: null,
    winners: [],
    finishReason: null,
    bag: [],
    timer: null,
    hintTimers: [],
    phaseEndsAt: null
  };
}

function makeRoom(code, hostId, roomName) {
  return {
    code,
    hostId,
    name: roomName,
    createdAt: Date.now(),
    players: new Map(),
    game: {
      type: null,
      phase: 'lobby',
      word: null,
      imposterId: null,
      viewed: new Set(),
      remainingWords: shuffle(WORDS),
      lastAnswer: null
    },
    draw: makeDrawState()
  };
}

function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function broadcast(room, obj, exceptId) {
  const msg = JSON.stringify(obj);
  for (const p of room.players.values()) {
    if (exceptId && p.id === exceptId) continue;
    if (p.ws.readyState === WebSocket.OPEN) p.ws.send(msg);
  }
}

function sendToFiltered(room, obj, predicate) {
  const msg = JSON.stringify(obj);
  for (const p of room.players.values()) {
    if (predicate(p)) {
      if (p.ws.readyState === WebSocket.OPEN) p.ws.send(msg);
    }
  }
}

function listPlayers(room) {
  return [...room.players.values()].map(p => ({ id: p.id, name: p.name, isHost: p.id === room.hostId }));
}

function computeDrawerMvp(room) {
  const d = room.draw;
  let bestId = null;
  let bestPts = 0;
  for (const id of Object.keys(d.drawerTotals || {})) {
    if (!room.players.has(id)) continue;
    const pts = d.drawerTotals[id] || 0;
    if (pts > bestPts) { bestPts = pts; bestId = id; }
  }
  if (!bestId) return null;
  return { id: bestId, name: room.players.get(bestId).name, points: bestPts };
}

function drawPublicState(room) {
  const d = room.draw;
  const drawer = d.drawerId ? room.players.get(d.drawerId) : null;
  const showWord = d.phase === 'turn_end' || d.phase === 'finished';
  return {
    type: 'draw',
    phase: d.phase,
    active: d.active,
    turnSeconds: d.turnSeconds,
    targetPoints: d.targetPoints,
    pointsMode: d.pointsMode,
    round: d.round,
    turnIndex: d.turnIndex,
    order: d.order.slice(),
    drawerId: d.drawerId,
    drawerName: drawer ? drawer.name : '',
    phaseEndsAt: d.phaseEndsAt,
    mask: d.phase === 'drawing' && d.word ? buildMask(d.word, d.revealed) : null,
    guessed: d.guessed.slice(),
    scores: d.scores,
    turnEarned: d.turnEarned,
    streaks: d.streaks,
    drawerMvp: d.phase === 'finished' ? computeDrawerMvp(room) : null,
    lastSummary: d.phase === 'turn_end' ? d.lastSummary : null,
    word: showWord ? (d.word || (d.lastSummary && d.lastSummary.word) || null) : null,
    winners: d.winners,
    finishReason: d.finishReason,
    playersCount: room.players.size,
    viewedCount: 0,
    lastAnswer: null
  };
}

function roomPublicState(room) {
  if (room.draw && room.draw.active) return drawPublicState(room);
  const g = room.game || {};
  return {
    type: g.type || null,
    phase: g.phase || 'lobby',
    viewedCount: g.viewed ? g.viewed.size : 0,
    playersCount: room.players.size,
    lastAnswer: g.lastAnswer || null
  };
}

function broadcastGameState(room) {
  broadcast(room, { type: 'game_state', game: roomPublicState(room) });
}

function broadcastRoomList() {
  const list = [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size }));
  const msg = JSON.stringify({ type: 'rooms', rooms: list });
  wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(msg); });
}

function drawWord(room) {
  if (!room.game.remainingWords || room.game.remainingWords.length === 0) {
    room.game.remainingWords = shuffle(WORDS);
  }
  return room.game.remainingWords.pop();
}

function startImposter(room) {
  if (room.draw && room.draw.active) {
    if (room.draw.phase === 'finished') endDrawGame(room);
    else return { error: 'لعبة الرسم جارية الآن. أنهِها أولاً.' };
  }
  const ids = [...room.players.keys()];
  if (ids.length < 3) return { error: 'تحتاج 3 لاعبين على الأقل لبدء لعبة من الإمبوستر.' };

  const imposterId = ids[Math.floor(Math.random() * ids.length)];
  const word = drawWord(room);

  room.game.type = 'imposter';
  room.game.phase = 'reveal';
  room.game.word = word;
  room.game.imposterId = imposterId;
  room.game.viewed = new Set();
  room.game.startedAt = Date.now();
  room.game.lastAnswer = null;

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
  broadcast(room, { type: 'system', text: 'بدأت لعبة من الإمبوستر. كل لاعب يفتح دوره بسرية.' });
  return { ok: true };
}

function endGame(room, announce) {
  if (room.draw && room.draw.active) {
    endDrawGame(room, announce);
    return;
  }
  room.game.type = null;
  room.game.phase = 'lobby';
  room.game.word = null;
  room.game.imposterId = null;
  room.game.viewed = new Set();
  room.game.lastAnswer = null;
  broadcast(room, { type: 'game_state', game: roomPublicState(room) });
  if (announce) broadcast(room, { type: 'system', text: announce });
}

// ---------- Shared Arabic text helpers for guessing ----------
function normalizeAr(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\u0621-\u064Aa-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactText(s) {
  return normalizeAr(s).replace(/\s+/g, '');
}

function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function isCloseGuess(guess, word) {
  const g = compactText(guess);
  const w = compactText(word);
  if (!g || !w || g === w) return false;
  const dist = editDistance(g, w);
  const threshold = w.length <= 4 ? 1 : w.length <= 7 ? 1 : 2;
  return dist <= threshold;
}

// Build word groups of characters so Arabic words stay readable: [['س','_','_'], ...]
function buildMask(word, revealedIndices) {
  const set = new Set(revealedIndices || []);
  const words = String(word).split(/\s+/).filter(Boolean);
  const groups = [];
  let idx = 0;
  for (let w = 0; w < words.length; w++) {
    const chars = [...words[w]];
    const group = [];
    for (const ch of chars) {
      group.push(set.has(idx) ? ch : '_');
      idx++;
    }
    groups.push(group);
  }
  return groups;
}

function revealRandomLetters(room, count) {
  const d = room.draw;
  if (d.phase !== 'drawing' || !d.word) return;
  const chars = [...d.word.replace(/\s+/g, '')];
  const revealed = new Set(d.revealed);
  const candidates = [];
  for (let i = 0; i < chars.length; i++) if (!revealed.has(i)) candidates.push(i);
  const maxReveal = Math.max(0, chars.length - (chars.length > 4 ? 2 : 1));
  const allowed = Math.max(0, maxReveal - revealed.size);
  const n = Math.min(count, allowed, candidates.length);
  if (n <= 0) return;
  const shuffled = shuffle(candidates);
  for (let i = 0; i < n; i++) d.revealed.push(shuffled[i]);
  broadcastGameState(room);
}

// ---------- Gartic-style Draw & Guess game ----------
function clearDrawTimers(d) {
  if (d.timer) { clearTimeout(d.timer); d.timer = null; }
  if (d.hintTimers && d.hintTimers.length) {
    for (const t of d.hintTimers) clearTimeout(t);
    d.hintTimers = [];
  }
}

function drawBagNext(d) {
  if (!d.bag || d.bag.length < 6) {
    const fresh = shuffle(WORDS);
    d.bag = (d.bag || []).concat(fresh.filter(w => !d.bag.includes(w)));
  }
  return d.bag.pop() || WORDS[Math.floor(Math.random() * WORDS.length)];
}

function syncDrawOrder(room) {
  const d = room.draw;
  const currentIds = [...room.players.keys()];
  const currentSet = new Set(currentIds);
  const oldOrder = d.order.slice();
  d.order = d.order.filter(id => currentSet.has(id));
  // If someone before the current turn left, keep turnIndex pointing at the same player
  const removedBefore = oldOrder.slice(0, d.turnIndex).filter(id => !currentSet.has(id)).length;
  if (removedBefore > 0) d.turnIndex = Math.max(0, d.turnIndex - removedBefore);
  for (const id of currentIds) {
    if (!d.order.includes(id)) d.order.push(id);
  }
}

function startDrawGame(room, settings) {
  if (room.draw && room.draw.active && room.draw.phase !== 'finished') return { error: 'لعبة الرسم بدأت بالفعل.' };
  if (room.game && room.game.type === 'imposter' && room.game.phase !== 'lobby') {
    return { error: 'لعبة أخرى جارية الآن. أنهِها أولاً.' };
  }
  if (room.players.size < 2) return { error: 'تحتاج لاعبين على الأقل (2) لبدء لعبة ارسم وخمّن.' };

  const allowedTimes = [45, 60, 75, 90, 120];
  let turnSeconds = Number(settings && settings.turnSeconds) || 60;
  if (!allowedTimes.includes(turnSeconds)) turnSeconds = Math.max(30, Math.min(180, turnSeconds));
  let targetPoints = Number(settings && settings.targetPoints) || 80;
  targetPoints = Math.max(20, Math.min(500, Math.round(targetPoints)));

  clearDrawTimers(room.draw);
  room.draw = makeDrawState();
  const d = room.draw;
  d.active = true;
  d.turnSeconds = turnSeconds;
  d.targetPoints = targetPoints;
  d.pointsMode = settings && settings.pointsMode === 'gartic' ? 'gartic' : 'classic13';
  d.order = shuffle([...room.players.keys()]);
  d.scores = {};
  for (const id of d.order) d.scores[id] = 0;
  d.bag = shuffle(WORDS);
  room.game.type = null;
  room.game.phase = 'lobby';

  broadcast(room, { type: 'system', text: `بدأت لعبة ارسم وخمّن! الوقت: ${turnSeconds} ثانية للكلمة — نقاط الفوز: ${targetPoints}.` });
  startDrawTurn(room);
  return { ok: true };
}

function startDrawTurn(room) {
  const d = room.draw;
  clearDrawTimers(d);
  if (!d.active) return;

  if (room.players.size < 2) {
    finishDrawMatch(room, [], 'not_enough_players');
    return;
  }

  syncDrawOrder(room);
  if (!d.order.length) {
    finishDrawMatch(room, [], 'not_enough_players');
    return;
  }

  if (d.turnIndex >= d.order.length) {
    d.turnIndex = 0;
    d.round += 1;
  }
  if (d.round > 20) {
    finishDrawMatch(room, null, 'max_rounds');
    return;
  }

  d.drawerId = d.order[d.turnIndex];
  if (!room.players.has(d.drawerId)) {
    d.turnIndex = 0;
    d.drawerId = d.order[0];
  }

  d.word = null;
  d.revealed = [];
  d.guessed = [];
  d.turnEarned = {};
  d.strokes = [];
  d.strokeById = Object.create(null);
  d.drawerBonusGiven = false;
  d.lastSummary = null;
  d.winners = [];
  d.finishReason = null;

  d.wordChoices = [drawBagNext(d), drawBagNext(d), drawBagNext(d)];
  // Ensure 3 distinct choices
  for (let i = 1; i < d.wordChoices.length; i++) {
    let guard = 0;
    while (d.wordChoices.indexOf(d.wordChoices[i]) !== i && guard++ < 30) {
      d.wordChoices[i] = drawBagNext(d);
    }
  }

  d.phase = 'choosing';
  d.phaseEndsAt = Date.now() + 12000;
  d.turnSerial = (d.turnSerial || 0) + 1;

  // Broadcast game_state BEFORE draw_choices so clients apply the new turn first and never wipe fresh choices
  broadcastGameState(room);

  const drawer = room.players.get(d.drawerId);
  if (drawer) {
    send(drawer.ws, { type: 'draw_choices', choices: d.wordChoices, endsAt: d.phaseEndsAt, drawerId: d.drawerId, round: d.round, turnIndex: d.turnIndex });
    send(drawer.ws, { type: 'draw_snapshot', strokes: [] });
    broadcast(room, { type: 'system', text: `دور ${drawer.name} للرسم! (الدورة ${d.round})` });
  }
  d.timer = setTimeout(() => {
    if (d.active && d.phase === 'choosing') beginDrawRound(room, d.wordChoices[0]);
  }, 12000);
}

function beginDrawRound(room, word) {
  const d = room.draw;
  if (!d.active || d.phase !== 'choosing') return;
  clearDrawTimers(d);

  d.word = String(word || d.wordChoices[0] || WORDS[0]).trim();
  d.wordChoices = [];
  d.phase = 'drawing';
  d.phaseEndsAt = Date.now() + d.turnSeconds * 1000;

  const drawer = room.players.get(d.drawerId);
  if (drawer) send(drawer.ws, { type: 'draw_word', word: d.word, endsAt: d.phaseEndsAt, round: d.round, turnIndex: d.turnIndex });

  broadcastGameState(room);

  const totalMs = d.turnSeconds * 1000;
  d.hintTimers.push(setTimeout(() => {
    if (d.active && d.phase === 'drawing') revealRandomLetters(room, 1);
  }, Math.floor(totalMs * 0.45)));
  d.hintTimers.push(setTimeout(() => {
    if (d.active && d.phase === 'drawing') revealRandomLetters(room, 2);
  }, Math.floor(totalMs * 0.75)));

  d.timer = setTimeout(() => finishDrawTurn(room, 'time'), totalMs);
}

function computeDrawWinners(room) {
  const d = room.draw;
  const ids = [...room.players.keys()];
  if (!ids.length) return [];
  let max = -1;
  for (const id of ids) {
    const s = d.scores[id] || 0;
    if (s > max) max = s;
  }
  if (max < d.targetPoints) return [];
  return ids.filter(id => (d.scores[id] || 0) === max);
}

function computeTopScorers(room) {
  const d = room.draw;
  const ids = [...room.players.keys()];
  if (!ids.length) return [];
  let max = -1;
  for (const id of ids) {
    const s = d.scores[id] || 0;
    if (s > max) max = s;
  }
  return ids.filter(id => (d.scores[id] || 0) === max);
}

function checkTargetWin(room) {
  const winners = computeDrawWinners(room);
  if (winners.length) {
    finishDrawMatch(room, winners, 'target');
    return true;
  }
  return false;
}

function handleDrawGuess(room, ws, rawText) {
  const d = room.draw;
  const text = String(rawText || '').slice(0, 120).trim();
  if (!text) return;
  const player = room.players.get(ws.id);
  const fromName = player ? player.name : 'لاعب';

  if (!d.active || (d.phase !== 'drawing' && d.phase !== 'choosing')) {
    broadcast(room, { type: 'chat', from: fromName, fromId: ws.id, text, at: Date.now() });
    return;
  }

  if (d.phase === 'choosing') {
    broadcast(room, { type: 'chat', from: fromName, fromId: ws.id, text, at: Date.now() });
    return;
  }

  const isDrawer = ws.id === d.drawerId;
  const alreadyGuessed = d.guessed.includes(ws.id);

  // Drawer and players who already guessed can chat safely without spoiling the word
  if (isDrawer || alreadyGuessed) {
    sendToFiltered(room, {
      type: 'draw_event',
      kind: 'group_chat',
      fromId: ws.id,
      name: fromName,
      text
    }, p => p.id === d.drawerId || d.guessed.includes(p.id));
    return;
  }

  const g = compactText(text);
  const w = compactText(d.word || '');
  if (g && w && g === w) {
    d.guessed.push(ws.id);
    const place = d.guessed.length;
    const isGarticMode = d.pointsMode === 'gartic';

    // Base points
    let pts;
    if (isGarticMode) {
      const remainRatio = Math.max(0, Math.min(1, (d.phaseEndsAt - Date.now()) / (d.turnSeconds * 1000)));
      pts = Math.max(20, Math.round(40 + 110 * remainRatio) - (place - 1) * 3);
    } else {
      pts = Math.max(1, 13 - place);
    }

    // Streak bonus: +2 if this player also guessed correctly last turn
    d.streaks[ws.id] = d.lastGuessTurn[ws.id] === d.turnSerial - 1 ? (d.streaks[ws.id] || 0) + 1 : 1;
    d.lastGuessTurn[ws.id] = d.turnSerial;
    const streakCount = d.streaks[ws.id];
    const bonus = streakCount >= 2 ? 2 : 0;

    d.scores[ws.id] = (d.scores[ws.id] || 0) + pts + bonus;
    d.turnEarned[ws.id] = (d.turnEarned[ws.id] || 0) + pts + bonus;

    broadcast(room, {
      type: 'draw_event',
      kind: 'correct',
      playerId: ws.id,
      name: fromName,
      place,
      points: pts,
      bonus,
      streak: streakCount
    });
    broadcastGameState(room);

    if (checkTargetWin(room)) return;

    // Drawer bonus: classic13 gives +13 once on first guess; gartic mode gives +15 per correct guesser
    const giveDrawerBonus = isGarticMode || !d.drawerBonusGiven;
    if (giveDrawerBonus) {
      d.drawerBonusGiven = true;
      const drawerPts = isGarticMode ? 15 : 13;
      d.scores[d.drawerId] = (d.scores[d.drawerId] || 0) + drawerPts;
      d.turnEarned[d.drawerId] = (d.turnEarned[d.drawerId] || 0) + drawerPts;
      d.drawerTotals[d.drawerId] = (d.drawerTotals[d.drawerId] || 0) + drawerPts;
      const drawer = room.players.get(d.drawerId);
      broadcast(room, {
        type: 'draw_event',
        kind: 'drawer_points',
        playerId: d.drawerId,
        name: drawer ? drawer.name : 'الرسام',
        points: drawerPts,
        perGuesser: isGarticMode
      });
      broadcastGameState(room);
      if (checkTargetWin(room)) return;
    }

    // End turn early when all other players guessed
    const otherIds = [...room.players.keys()].filter(id => id !== d.drawerId);
    if (otherIds.length > 0 && otherIds.every(id => d.guessed.includes(id))) {
      finishDrawTurn(room, 'all_guessed');
    }
    return;
  }

  if (isCloseGuess(text, d.word || '')) {
    send(ws, { type: 'draw_event', kind: 'close', name: fromName, text });
    return;
  }

  broadcast(room, { type: 'draw_event', kind: 'guess', fromId: ws.id, name: fromName, text });
}

function finishDrawTurn(room, reason) {
  const d = room.draw;
  if (!d.active || d.phase === 'turn_end' || d.phase === 'finished') return;
  clearDrawTimers(d);

  const word = d.word || d.wordChoices[0] || '';
  d.word = word;

  const earnedList = [];
  for (const [id, pts] of Object.entries(d.turnEarned)) {
    if (pts <= 0) continue;
    const p = room.players.get(id);
    earnedList.push({ id, name: p ? p.name : 'لاعب', points: pts, isDrawer: id === d.drawerId });
  }
  earnedList.sort((a, b) => b.points - a.points);

  d.lastSummary = {
    word,
    reason,
    drawerId: d.drawerId,
    drawerName: room.players.get(d.drawerId) ? room.players.get(d.drawerId).name : 'الرسام',
    guessedCount: d.guessed.length,
    guessedNames: d.guessed.map(id => room.players.get(id) ? room.players.get(id).name : 'غادر'),
    earned: earnedList
  };

  if (checkTargetWin(room)) return;

  d.phase = 'turn_end';
  d.phaseEndsAt = Date.now() + 6000;
  broadcastGameState(room);
  d.timer = setTimeout(() => advanceDrawTurn(room), 6000);
}

function advanceDrawTurn(room) {
  const d = room.draw;
  clearDrawTimers(d);
  if (!d.active) return;
  d.turnIndex += 1;
  startDrawTurn(room);
}

function finishDrawMatch(room, winnerIds, reason) {
  const d = room.draw;
  clearDrawTimers(d);
  if (reason === 'not_enough_players') {
    d.active = false;
    d.phase = 'idle';
    d.word = null;
    d.phaseEndsAt = null;
    broadcastGameState(room);
    broadcast(room, { type: 'system', text: 'انتهت لعبة الرسم لعدم وجود لاعبين كافيين.' });
    return;
  }

  d.active = true;
  d.phase = 'finished';
  d.phaseEndsAt = null;
  d.winners = Array.isArray(winnerIds) && winnerIds.length ? winnerIds : computeTopScorers(room);
  d.finishReason = reason || 'manual';

  if (!d.word && d.lastSummary) d.word = d.lastSummary.word;

  broadcastGameState(room);
  const names = d.winners.map(id => room.players.get(id) ? room.players.get(id).name : '؟').join(' و ');
  const msg = d.winners.length
    ? `🎉 انتهت المباراة! الفائز: ${names} (${d.scores[d.winners[0]] || 0} نقطة)`
    : 'انتهت المباراة!';
  broadcast(room, { type: 'system', text: msg });
}

function endDrawGame(room, announce) {
  const d = room.draw;
  clearDrawTimers(d);
  room.draw = makeDrawState();
  room.game.type = null;
  room.game.phase = 'lobby';
  broadcastGameState(room);
  if (announce) broadcast(room, { type: 'system', text: announce });
}

function sendDrawContextToPlayer(room, ws, playerId) {
  const d = room.draw;
  if (!d.active) return;
  send(ws, { type: 'draw_snapshot', strokes: d.strokes });
  if (d.drawerId === playerId) {
    if (d.phase === 'choosing' && d.wordChoices.length) {
      send(ws, { type: 'draw_choices', choices: d.wordChoices, endsAt: d.phaseEndsAt, drawerId: d.drawerId, round: d.round, turnIndex: d.turnIndex });
    } else if (d.phase === 'drawing' && d.word) {
      send(ws, { type: 'draw_word', word: d.word, endsAt: d.phaseEndsAt, round: d.round, turnIndex: d.turnIndex });
    }
  }
}

function sanitizeDrawBatch(msg) {
  if (!Array.isArray(msg.items)) return [];
  const out = [];
  for (const item of msg.items.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const sid = String(item.s || '').slice(0, 40);
    if (!sid) continue;
    const color = /^#[0-9a-fA-F]{6}$/.test(item.c) ? item.c : '#1a1a2e';

    if (item.k === 'fill') {
      const rawR = Array.isArray(item.r) ? item.r.slice(0, 2400) : [];
      const rects = [];
      for (let i = 0; i + 3 < rawR.length; i += 4) {
        const x = Math.round(Number(rawR[i])), y = Math.round(Number(rawR[i + 1]));
        let w = Math.round(Number(rawR[i + 2])), h = Math.round(Number(rawR[i + 3]));
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
        if (x < 0 || y < 0 || x >= 1200 || y >= 840 || w < 1 || h < 1) continue;
        w = Math.min(w, 1200 - x);
        h = Math.min(h, 840 - y);
        rects.push(x, y, w, h);
      }
      if (rects.length >= 4) out.push({ s: sid, k: 'fill', c: color, r: rects });
      continue;
    }

    const size = Math.max(2, Math.min(60, Number(item.w) || 6));
    const erase = !!item.e;
    const rawPts = Array.isArray(item.p) ? item.p.slice(0, 200) : [];
    const pts = [];
    for (let i = 0; i + 1 < rawPts.length; i += 2) {
      const x = Number(rawPts[i]), y = Number(rawPts[i + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pts.push(Math.max(0, Math.min(1, Math.round(x * 1000) / 1000)));
        pts.push(Math.max(0, Math.min(1, Math.round(y * 1000) / 1000)));
      }
    }
    if (pts.length >= 2) out.push({ s: sid, c: color, w: size, e: erase, p: pts });
  }
  return out;
}

function applyDrawBatch(d, cleanItems) {
  const stored = [];
  for (const item of cleanItems) {
    let stroke = d.strokeById[item.s];
    if (!stroke) {
      if (d.strokes.length >= 2000) continue;
      if (item.k === 'fill') {
        stroke = { s: item.s, k: 'fill', c: item.c, r: [] };
      } else {
        stroke = { s: item.s, c: item.c, w: item.w, e: item.e, p: [] };
      }
      d.strokes.push(stroke);
      d.strokeById[item.s] = stroke;
    }
    if (item.k === 'fill') {
      for (const v of item.r) stroke.r.push(v);
      if (stroke.r.length > 4800) stroke.r = stroke.r.slice(stroke.r.length - 4800);
    } else {
      for (const v of item.p) stroke.p.push(v);
      if (stroke.p.length > 4000) stroke.p = stroke.p.slice(stroke.p.length - 4000);
    }
    stored.push(item);
  }
  return stored;
}

function leaveCurrentRoom(ws, notifySelf) {
  const code = ws.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  ws.roomCode = null;
  if (!room) return;

  // Ignore stale sockets that were already replaced by a resume_room reconnect
  const currentEntry = room.players.get(ws.id);
  if (currentEntry && currentEntry.ws !== ws) {
    if (notifySelf) send(ws, { type: 'left' });
    return;
  }

  const was = room.players.get(ws.id);
  room.players.delete(ws.id);
  if (room.game && room.game.viewed) room.game.viewed.delete(ws.id);

  if (room.players.size === 0) {
    if (room.draw && room.draw.active) clearDrawTimers(room.draw);
    rooms.delete(code);
  } else {
    if (room.hostId === ws.id) {
      const next = room.players.values().next().value;
      room.hostId = next.id;
      next.isHost = true;
      send(next.ws, { type: 'host_now', isHost: true });
      broadcast(room, { type: 'system', text: `${was ? was.name : 'المضيف'} غادر. ${next.name} هو المضيف الآن.` });
    } else {
      broadcast(room, { type: 'system', text: `${was ? was.name : 'لاعب'} غادر الغرفة.` });
    }

    if (room.draw && room.draw.active) {
      handleDrawPlayerLeft(room, was ? was.id : ws.id);
    }

    if (room.game && room.game.type === 'imposter' && room.game.phase !== 'lobby') {
      if (was && was.id === room.game.imposterId) {
        room.game.phase = 'result';
        room.game.lastAnswer = { word: room.game.word, imposterName: was.name, reason: 'left' };
        broadcast(room, { type: 'imposter_answer', word: room.game.word, imposterName: room.game.lastAnswer.imposterName, reason: 'left' });
        broadcast(room, { type: 'game_state', game: roomPublicState(room) });
      } else if (room.players.size < 3) {
        endGame(room, 'انتهت الجولة لعدم وجود لاعبين كافيين.');
      } else {
        broadcast(room, { type: 'game_state', game: roomPublicState(room) });
      }
    }

    broadcast(room, { type: 'players', players: listPlayers(room) });
  }

  if (notifySelf) send(ws, { type: 'left' });
  broadcastRoomList();
}

function handleDrawPlayerLeft(room, leftId) {
  const d = room.draw;
  if (!d.active) return;

  // Remove left player from order without skipping anyone
  const idxInOrder = d.order.indexOf(leftId);
  if (idxInOrder !== -1) {
    d.order.splice(idxInOrder, 1);
    if (idxInOrder < d.turnIndex) d.turnIndex = Math.max(0, d.turnIndex - 1);
  }
  d.guessed = d.guessed.filter(id => id !== leftId);

  if (room.players.size < 2) {
    finishDrawMatch(room, [], 'not_enough_players');
    return;
  }

  if ((d.phase === 'choosing' || d.phase === 'drawing') && leftId === d.drawerId) {
    finishDrawTurn(room, 'drawer_left');
  } else {
    // Check if remaining players all guessed
    const otherIds = [...room.players.keys()].filter(id => id !== d.drawerId);
    if (d.phase === 'drawing' && otherIds.length > 0 && otherIds.every(id => d.guessed.includes(id))) {
      finishDrawTurn(room, 'all_guessed');
    } else {
      broadcastGameState(room);
    }
  }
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
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end();
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
      '.json': 'application/json; charset=utf-8'
    };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });

wss.on('connection', (ws) => {
  ws.id = Math.random().toString(36).slice(2, 10);
  ws.roomCode = null;
  ws.playerName = null;

  send(ws, { type: 'hello', id: ws.id, ips: getLocalIPs(), port: Number(PORT) });
  send(ws, { type: 'rooms', rooms: [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size })) });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'create_room') {
      const name = String(msg.name || 'لاعب').slice(0, 24).trim() || 'لاعب';
      const roomName = String(msg.roomName || 'غرفة لعب').slice(0, 30).trim() || 'غرفة لعب';
      let code;
      do { code = makeCode(); } while (rooms.has(code));
      const room = makeRoom(code, ws.id, roomName);
      room.players.set(ws.id, { id: ws.id, name, ws, isHost: true });
      rooms.set(code, room);
      ws.roomCode = code;
      ws.playerName = name;
      send(ws, { type: 'joined', code, roomName: room.name, isHost: true, players: listPlayers(room), selfId: ws.id, game: roomPublicState(room) });
      broadcastRoomList();
    }

    else if (msg.type === 'join_room') {
      const name = String(msg.name || 'لاعب').slice(0, 24).trim() || 'لاعب';
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) { send(ws, { type: 'error', message: 'الغرفة غير موجودة. تأكد من الكود.' }); return; }
      if (room.players.size >= 12) { send(ws, { type: 'error', message: 'الغرفة ممتلئة.' }); return; }
      leaveCurrentRoom(ws);
      room.players.set(ws.id, { id: ws.id, name, ws, isHost: false });
      ws.roomCode = code;
      ws.playerName = name;
      send(ws, { type: 'joined', code, roomName: room.name, isHost: false, players: listPlayers(room), selfId: ws.id, game: roomPublicState(room) });
      if (room.draw.active) {
        send(room.players.get(ws.id).ws, { type: 'system', text: 'انضممت أثناء لعبة الرسم. يمكنك المشاهدة والتخمين الآن!' });
        sendDrawContextToPlayer(room, ws, ws.id);
      }
      broadcast(room, { type: 'system', text: `${name} انضم للغرفة` }, ws.id);
      broadcast(room, { type: 'players', players: listPlayers(room) });
      if (room.game && room.game.type === 'imposter' && room.game.phase !== 'lobby') {
        send(ws, { type: 'system', text: 'هناك جولة جارية. انتظر الجولة القادمة.' });
        send(ws, { type: 'game_state', game: roomPublicState(room) });
      }
      broadcastRoomList();
    }

    else if (msg.type === 'resume_room') {
      const code = String(msg.code || '').toUpperCase().trim();
      const name = String(msg.name || 'لاعب').slice(0, 24).trim() || 'لاعب';
      const oldId = String(msg.playerId || '').trim();
      const room = rooms.get(code);
      if (!room) { send(ws, { type: 'resume_failed', message: 'انتهت الجلسة، انضم مرة أخرى.' }); return; }

      const existing = oldId && room.players.get(oldId);
      if (existing) {
        // Detach old socket safely so its 'close' event won't remove the player
        const oldWs = existing.ws;
        if (oldWs && oldWs !== ws) {
          oldWs.roomCode = null;
          try { oldWs.close(); } catch {}
        }
        existing.ws = ws;
        existing.name = name;
        ws.id = oldId;
        ws.roomCode = code;
        ws.playerName = name;
        send(ws, { type: 'joined', code, roomName: room.name, isHost: room.hostId === oldId, players: listPlayers(room), selfId: oldId, game: roomPublicState(room) });
        if (room.draw.active) sendDrawContextToPlayer(room, ws, oldId);
        if (room.game && room.game.type === 'imposter' && room.game.phase !== 'lobby' && room.game.imposterId) {
          const isImp = room.game.imposterId === oldId;
          send(ws, { type: 'imposter_role', role: isImp ? 'imposter' : 'crew', word: isImp ? null : room.game.word, total: room.players.size });
          send(ws, { type: 'game_state', game: roomPublicState(room) });
        }
        broadcast(room, { type: 'players', players: listPlayers(room) });
      } else {
        if (room.players.size >= 12) { send(ws, { type: 'resume_failed', message: 'الغرفة ممتلئة.' }); return; }
        leaveCurrentRoom(ws);
        room.players.set(ws.id, { id: ws.id, name, ws, isHost: false });
        ws.roomCode = code;
        ws.playerName = name;
        send(ws, { type: 'joined', code, roomName: room.name, isHost: false, players: listPlayers(room), selfId: ws.id, game: roomPublicState(room) });
        if (room.draw.active) sendDrawContextToPlayer(room, ws, ws.id);
        broadcast(room, { type: 'system', text: `${name} انضم للغرفة` }, ws.id);
        broadcast(room, { type: 'players', players: listPlayers(room) });
        broadcastRoomList();
      }
    }

    else if (msg.type === 'chat') {
      const room = rooms.get(ws.roomCode);
      if (!room) { send(ws, { type: 'error', message: 'لست داخل غرفة.' }); return; }
      const text = String(msg.text || '').slice(0, 500).trim();
      if (!text) return;
      // Route chat to draw guessing when draw game is running
      if (room.draw.active && (room.draw.phase === 'drawing' || room.draw.phase === 'choosing')) {
        handleDrawGuess(room, ws, text);
        return;
      }
      broadcast(room, { type: 'chat', from: ws.playerName || 'لاعب', fromId: ws.id, text, at: Date.now() });
    }

    else if (msg.type === 'leave_room') {
      leaveCurrentRoom(ws, true);
    }

    else if (msg.type === 'list_rooms') {
      send(ws, { type: 'rooms', rooms: [...rooms.values()].map(r => ({ code: r.code, name: r.name, count: r.players.size })) });
    }

    else if (msg.type === 'start_imposter') {
      const room = rooms.get(ws.roomCode);
      if (!room) { send(ws, { type: 'error', message: 'لست داخل غرفة.' }); return; }
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: 'فقط المضيف يمكنه بدء اللعبة.' }); return; }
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
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: 'فقط المضيف يمكنه كشف النتيجة.' }); return; }
      if (room.game.type !== 'imposter' || !room.game.word) { send(ws, { type: 'error', message: 'لا توجد جولة جارية.' }); return; }
      const imp = room.players.get(room.game.imposterId);
      room.game.phase = 'result';
      room.game.lastAnswer = { word: room.game.word, imposterName: imp ? imp.name : '؟', reason: null };
      broadcast(room, { type: 'imposter_answer', word: room.game.lastAnswer.word, imposterName: room.game.lastAnswer.imposterName, reason: null });
      broadcast(room, { type: 'game_state', game: roomPublicState(room) });
    }

    else if (msg.type === 'new_imposter_round') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: 'فقط المضيف يمكنه بدء جولة جديدة.' }); return; }
      const r = startImposter(room);
      if (r.error) send(ws, { type: 'error', message: r.error });
    }

    // ---------- Draw game messages ----------
    else if (msg.type === 'start_draw') {
      const room = rooms.get(ws.roomCode);
      if (!room) { send(ws, { type: 'error', message: 'لست داخل غرفة.' }); return; }
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: 'فقط المضيف يمكنه بدء اللعبة.' }); return; }
      const r = startDrawGame(room, { turnSeconds: msg.turnSeconds, targetPoints: msg.targetPoints, pointsMode: msg.pointsMode });
      if (r.error) send(ws, { type: 'error', message: r.error });
    }

    else if (msg.type === 'draw_react') {
      const room = rooms.get(ws.roomCode);
      if (!room || !room.draw.active) return;
      const ALLOWED = ['😂', '👏', '🔥', '😍', '🤔', '❤️', '🎉', '😱'];
      if (!ALLOWED.includes(msg.emoji)) return;
      const now = Date.now();
      if (ws.lastReactAt && now - ws.lastReactAt < 250) return;
      ws.lastReactAt = now;
      broadcast(room, { type: 'draw_react', emoji: msg.emoji, name: ws.playerName || 'لاعب', fromId: ws.id });
    }

    else if (msg.type === 'draw_choose_word') {
      const room = rooms.get(ws.roomCode);
      if (!room || !room.draw.active) return;
      const d = room.draw;
      if (ws.id !== d.drawerId) { send(ws, { type: 'error', message: 'فقط الرسام يختار الكلمة.' }); return; }
      if (d.phase !== 'choosing') return;
      const chosen = String(msg.word || '');
      if (!d.wordChoices.includes(chosen)) return;
      beginDrawRound(room, chosen);
    }

    else if (msg.type === 'draw_batch') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      const d = room.draw;
      if (!d.active || d.phase !== 'drawing' || ws.id !== d.drawerId) return;
      const clean = sanitizeDrawBatch(msg);
      if (!clean.length) return;
      const stored = applyDrawBatch(d, clean);
      if (stored.length) broadcast(room, { type: 'draw_batch', items: stored }, ws.id);
    }

    else if (msg.type === 'draw_undo') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      const d = room.draw;
      if (!d.active || d.phase !== 'drawing' || ws.id !== d.drawerId) return;
      const last = d.strokes.pop();
      if (last) delete d.strokeById[last.s];
      broadcast(room, { type: 'draw_snapshot', strokes: d.strokes });
    }

    else if (msg.type === 'draw_clear') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      const d = room.draw;
      if (!d.active || d.phase !== 'drawing' || ws.id !== d.drawerId) return;
      d.strokes = [];
      d.strokeById = Object.create(null);
      broadcast(room, { type: 'draw_snapshot', strokes: [] });
    }

    else if (msg.type === 'draw_sync') {
      const room = rooms.get(ws.roomCode);
      if (!room || !room.draw.active) return;
      sendDrawContextToPlayer(room, ws, ws.id);
    }

    else if (msg.type === 'end_game') {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      if (room.hostId !== ws.id) { send(ws, { type: 'error', message: 'فقط المضيف يمكنه إنهاء اللعبة.' }); return; }
      endGame(room, 'تم إنهاء اللعبة والعودة للغرفة.');
    }
  });

  ws.on('close', () => { leaveCurrentRoom(ws); });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running:');
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const ip of getLocalIPs()) console.log(`  Network: http://${ip.address}:${PORT}  (${ip.name})`);
  console.log('Share the URL with players.');
});
