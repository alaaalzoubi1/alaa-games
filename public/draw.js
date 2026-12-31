(() => {
  const $ = (id) => document.getElementById(id);
  const roomTitle = $('roomTitle');
  const roomCodeDisplay = $('roomCodeDisplay');
  const connPill = $('connPill');
  const connText = $('connText');
  const hostTag = $('hostTag');
  const selfInfo = $('selfInfo');
  const toastEl = $('toast');
  const backLink = $('backLink');
  const roundChip = $('roundChip');
  const targetChip = $('targetChip');
  const timerChip = $('timerChip');
  const timerFill = $('timerFill');
  const wordBanner = $('wordBanner');
  const wordChoicesBox = $('wordChoicesBox');
  const choicesGrid = $('choicesGrid');
  const turnSummaryBox = $('turnSummaryBox');
  const canvas = $('drawCanvas');
  const canvasOverlay = $('canvasOverlay');
  const drawTools = $('drawTools');
  const paletteEl = $('palette');
  const customColor = $('customColor');
  const sizesEl = $('sizes');
  const eraserBtn = $('eraserBtn');
  const undoBtn = $('undoBtn');
  const clearBtn = $('clearBtn');
  const fillBtn = $('fillBtn');
  const fillHint = $('fillHint');
  const hostStartBox = $('hostStartBox');
  const turnSecondsSelect = $('turnSecondsSelect');
  const targetPointsSelect = $('targetPointsSelect');
  const pointsModeSelect = $('pointsModeSelect');
  const soundBtn = $('soundBtn');
  const reactionsBar = $('reactionsBar');
  const reactionLayer = $('reactionLayer');
  const confettiCanvas = $('confettiCanvas');
  const startDrawBtn = $('startDrawBtn');
  const hostActiveBox = $('hostActiveBox');
  const endDrawBtn = $('endDrawBtn');
  const nonHostHint = $('nonHostHint');
  const scoreBoard = $('scoreBoard');
  const chatLog = $('chatLog');
  const chatForm = $('chatForm');
  const chatInput = $('chatInput');
  const chatHint = $('chatHint');

  const LS_NAME = 'op_name';
  const LS_ROOM = 'op_room';
  const COLORS = [
    '#1a1a2e', '#ffffff', '#e63946', '#f77f00', '#f1c40f', '#2ecc71', '#00b894',
    '#00b4d8', '#2f80ed', '#6c5ce7', '#9b59b6', '#e84393', '#8d5b4c', '#7f8c8d'
  ];

  let ws = null;
  let selfId = null;
  let currentCode = null;
  let isHost = false;
  let players = [];
  let game = { type: null, phase: 'lobby' };
  let myWord = null;
  let myWordKey = '';
  let myChoices = [];
  let myChoicesKey = '';
  let lastTurnIdentity = '';
  let brushColor = '#1a1a2e';
  let brushSize = 11;
  let isEraser = false;
  let isFill = false;
  let lastScoresSig = '';
  let soundOn = true;
  try { soundOn = localStorage.getItem('op_sound') !== '0'; } catch {}

  // Canvas state
  const ctx = canvas.getContext('2d');
  let localStrokes = [];
  let localMap = Object.create(null);
  let activePointerId = null;
  let drawingStroke = null;
  let lastFlushAt = 0;

  function toast(msg, err) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2800);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function setConn(state, text) { connPill.className = 'conn-pill ' + (state || ''); connText.textContent = text; }
  function loadSession() { try { return JSON.parse(localStorage.getItem(LS_ROOM) || 'null'); } catch { return null; } }
  function saveSession(code, id, name) { localStorage.setItem(LS_ROOM, JSON.stringify({ code, id, name, at: Date.now() })); }
  function clearSession() { localStorage.removeItem(LS_ROOM); }
  function getName() { const s = loadSession(); return (s && s.name) || localStorage.getItem(LS_NAME) || ''; }

  // ---------- Canvas rendering ----------
  function clearCanvasSurface() {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  function drawDot(x, y, color, w, erase) {
    ctx.save();
    ctx.fillStyle = erase ? '#ffffff' : color;
    ctx.beginPath();
    ctx.arc(x * canvas.width, y * canvas.height, (w * canvas.width / 1000) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSeg(x1, y1, x2, y2, color, w, erase) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = erase ? '#ffffff' : color;
    ctx.lineWidth = w * (canvas.width / 1000);
    ctx.beginPath();
    ctx.moveTo(x1 * canvas.width, y1 * canvas.height);
    ctx.lineTo(x2 * canvas.width, y2 * canvas.height);
    ctx.stroke();
    ctx.restore();
  }

  function drawFillRects(color, r) {
    if (!Array.isArray(r)) return;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = color || '#1a1a2e';
    for (let i = 0; i + 3 < r.length; i += 4) {
      ctx.fillRect(r[i], r[i + 1], r[i + 2], r[i + 3]);
    }
    ctx.restore();
  }

  function applyItems(items, render) {
    for (const it of items || []) {
      if (it.k === 'fill') {
        let st = localMap[it.s];
        if (!st) {
          st = { s: it.s, k: 'fill', c: it.c, r: [] };
          localStrokes.push(st);
          localMap[it.s] = st;
        }
        for (const v of (it.r || [])) st.r.push(v);
        if (render) drawFillRects(it.c || st.c, it.r || []);
        continue;
      }
      let st = localMap[it.s];
      if (!st) {
        st = { s: it.s, c: it.c, w: it.w, e: it.e, p: [] };
        localStrokes.push(st);
        localMap[it.s] = st;
      }
      const prevCount = st.p.length / 2;
      for (const v of it.p) st.p.push(v);
      if (!render) continue;
      const totalCount = st.p.length / 2;
      if (prevCount === 0 && totalCount >= 1) drawDot(st.p[0], st.p[1], st.c, st.w, st.e);
      for (let i = Math.max(1, prevCount); i < totalCount; i++) {
        drawSeg(st.p[(i - 1) * 2], st.p[(i - 1) * 2 + 1], st.p[i * 2], st.p[i * 2 + 1], st.c, st.w, st.e);
      }
    }
  }

  function setStrokesSnapshot(strokes) {
    activePointerId = null;
    drawingStroke = null;
    localStrokes = [];
    localMap = Object.create(null);
    clearCanvasSurface();
    applyItems(strokes || [], true);
  }

  function canDrawNow() {
    return game && game.type === 'draw' && game.phase === 'drawing' && game.drawerId === selfId;
  }

  function canvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))
    };
  }

  function renderStrokeTail(st) {
    const drawn = st.localDrawn || 0;
    const count = st.p.length / 2;
    if (drawn === 0 && count >= 1) drawDot(st.p[0], st.p[1], st.c, st.w, st.e);
    for (let i = Math.max(1, drawn); i < count; i++) {
      drawSeg(st.p[(i - 1) * 2], st.p[(i - 1) * 2 + 1], st.p[i * 2], st.p[i * 2 + 1], st.c, st.w, st.e);
    }
    st.localDrawn = count;
  }

  function flushStrokeToServer(st) {
    if (!st) return;
    const sent = st.sentCount || 0;
    const total = st.p.length / 2;
    if (total <= sent) return;
    const pts = st.p.slice(sent * 2);
    st.sentCount = total;
    send({ type: 'draw_batch', items: [{ s: st.s, c: st.c, w: st.w, e: st.e, p: pts }] });
    lastFlushAt = performance.now();
  }

  function hexToRgb(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return { r: 26, g: 26, b: 46 };
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function doFloodFill(pos, colorHex) {
    const W = canvas.width, H = canvas.height;
    const startX = Math.max(0, Math.min(W - 1, Math.round(pos.x * W)));
    const startY = Math.max(0, Math.min(H - 1, Math.round(pos.y * H)));
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const octx = off.getContext('2d');
    octx.drawImage(canvas, 0, 0);
    const data = octx.getImageData(0, 0, W, H).data;
    const idx0 = (startY * W + startX) * 4;
    const tr = data[idx0], tg = data[idx0 + 1], tb = data[idx0 + 2];
    const { r: nr, g: ng, b: nb } = hexToRgb(colorHex);

    if (Math.abs(tr - nr) <= 8 && Math.abs(tg - ng) <= 8 && Math.abs(tb - nb) <= 8) return;

    const TOL = 48;
    const visited = new Uint8Array(W * H);
    const matches = (p) => {
      if (visited[p]) return false;
      const i = p * 4;
      return Math.abs(data[i] - tr) <= TOL && Math.abs(data[i + 1] - tg) <= TOL && Math.abs(data[i + 2] - tb) <= TOL;
    };

    const stack = [startY * W + startX];
    const rects = [];
    while (stack.length) {
      const p = stack.pop();
      if (visited[p]) continue;
      const y = Math.floor(p / W);
      const sx = p - y * W;
      let x1 = sx;
      while (x1 > 0 && matches(y * W + (x1 - 1))) x1--;
      let x2 = sx;
      while (x2 < W - 1 && matches(y * W + (x2 + 1))) x2++;
      for (let x = x1; x <= x2; x++) {
        const pp = y * W + x;
        visited[pp] = 1;
        const i = pp * 4;
        data[i] = nr; data[i + 1] = ng; data[i + 2] = nb; data[i + 3] = 255;
      }
      rects.push([x1, y, x2 - x1 + 1, 1]);
      for (const ny of [y - 1, y + 1]) {
        if (ny < 0 || ny >= H) continue;
        let inRun = false;
        for (let x = x1; x <= x2; x++) {
          const np = ny * W + x;
          if (matches(np)) {
            if (!inRun) { stack.push(np); inRun = true; }
          } else {
            inRun = false;
          }
        }
      }
    }
    if (!rects.length) return;

    rects.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const merged = [];
    for (const r of rects) {
      const last = merged[merged.length - 1];
      if (last && last[0] === r[0] && last[2] === r[2] && last[1] + last[3] === r[1]) {
        last[3] += r[3];
      } else {
        merged.push(r);
      }
    }
    const flat = [];
    for (const r of merged) {
      if (flat.length >= 2400) break;
      flat.push(r[0], r[1], r[2], r[3]);
    }
    if (!flat.length) return;
    const item = { s: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), k: 'fill', c: colorHex, r: flat };
    applyItems([item], true);
    send({ type: 'draw_batch', items: [item] });
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!canDrawNow()) return;
    e.preventDefault();
    if (isFill) {
      doFloodFill(canvasPos(e), brushColor);
      return;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    activePointerId = e.pointerId;
    const pos = canvasPos(e);
    const st = {
      s: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      c: brushColor,
      w: brushSize,
      e: isEraser,
      p: [pos.x, pos.y],
      localDrawn: 0,
      sentCount: 0
    };
    localStrokes.push(st);
    localMap[st.s] = st;
    drawingStroke = st;
    renderStrokeTail(st);
    flushStrokeToServer(st);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!canDrawNow() || activePointerId !== e.pointerId || !drawingStroke) return;
    e.preventDefault();
    const events = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    const list = events.length ? events : [e];
    for (const ev of list) {
      const pos = canvasPos(ev);
      drawingStroke.p.push(pos.x, pos.y);
    }
    renderStrokeTail(drawingStroke);
    if (performance.now() - lastFlushAt > 28) flushStrokeToServer(drawingStroke);
  });

  function endStroke(e) {
    if (activePointerId === null || (e && e.pointerId !== activePointerId)) return;
    flushStrokeToServer(drawingStroke);
    activePointerId = null;
    drawingStroke = null;
  }

  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------- Tools UI ----------
  function buildTools() {
    paletteEl.innerHTML = '';
    COLORS.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'color-swatch' + (c === brushColor && !isEraser ? ' selected' : '');
      b.style.background = c;
      b.dataset.color = c;
      b.setAttribute('aria-label', 'لون ' + c);
      b.addEventListener('click', () => {
        brushColor = c;
        isEraser = false;
        customColor.value = c;
        syncToolSelection();
      });
      paletteEl.appendChild(b);
    });

    customColor.addEventListener('input', () => {
      brushColor = customColor.value;
      isEraser = false;
      syncToolSelection();
    });

    sizesEl.querySelectorAll('.size-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        brushSize = Number(btn.dataset.size) || 11;
        syncToolSelection();
      });
    });

    eraserBtn.addEventListener('click', () => {
      isEraser = !isEraser;
      if (isEraser) isFill = false;
      syncToolSelection();
    });
    fillBtn.addEventListener('click', () => {
      isFill = !isFill;
      if (isFill) isEraser = false;
      syncToolSelection();
    });
    undoBtn.addEventListener('click', () => { if (canDrawNow()) send({ type: 'draw_undo' }); });
    clearBtn.addEventListener('click', () => { if (canDrawNow()) send({ type: 'draw_clear' }); });
    syncToolSelection();
  }

  function syncToolSelection() {
    paletteEl.querySelectorAll('.color-swatch').forEach(b => {
      b.classList.toggle('selected', b.dataset.color === brushColor && !isEraser);
    });
    sizesEl.querySelectorAll('.size-btn').forEach(b => {
      b.classList.toggle('selected', Number(b.dataset.size) === brushSize);
    });
    eraserBtn.classList.toggle('active', isEraser);
    fillBtn.classList.toggle('active', isFill);
    fillHint.style.display = (isFill && drawTools.style.display !== 'none') ? 'block' : 'none';
  }

  // ---------- WebSocket ----------
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    setConn('', 'جارٍ الاتصال...');
    ws = new WebSocket(proto + '://' + location.host);
    ws.onopen = () => setConn('ok', 'متصل');
    ws.onclose = () => { setConn('bad', 'انقطع الاتصال...'); selfId = null; setTimeout(connect, 1500); };
    ws.onerror = () => setConn('bad', 'مشكلة اتصال');
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handle(msg);
    };
  }
  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function handle(msg) {
    switch (msg.type) {
      case 'hello': {
        selfId = msg.id;
        selfInfo.textContent = 'المعرّف: #' + selfId;
        const s = loadSession();
        const qCode = (new URLSearchParams(location.search).get('code') || '').toUpperCase();
        const code = qCode || (s && s.code) || '';
        const name = getName();
        if (!code || !name) {
          location.href = 'index.html' + (code ? '?code=' + encodeURIComponent(code) : '');
          return;
        }
        currentCode = code;
        roomCodeDisplay.textContent = code;
        backLink.href = 'index.html?code=' + encodeURIComponent(code);
        if (s && s.id && s.code === code) {
          send({ type: 'resume_room', code, playerId: s.id, name });
        } else {
          send({ type: 'join_room', code, name });
        }
        break;
      }
      case 'joined': {
        currentCode = msg.code;
        isHost = !!msg.isHost;
        selfId = msg.selfId || selfId;
        players = msg.players || players;
        roomTitle.textContent = msg.roomName || 'غرفة';
        roomCodeDisplay.textContent = msg.code;
        backLink.href = 'index.html?code=' + encodeURIComponent(msg.code);
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        saveSession(msg.code, selfId, getName());
        applyGameState(msg.game || { type: null, phase: 'lobby' });
        if (game.type === 'imposter' && game.phase !== 'lobby') {
          location.href = 'imposter.html?code=' + encodeURIComponent(currentCode);
          return;
        }
        renderAll();
        break;
      }
      case 'players':
        players = msg.players || [];
        renderScoreBoard();
        break;
      case 'host_now':
        isHost = !!msg.isHost;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        if (isHost) toast('أنت الآن مضيف الغرفة');
        renderAll();
        break;
      case 'game_state':
        applyGameState(msg.game || game);
        if (game.type === 'imposter' && game.phase !== 'lobby') {
          location.href = 'imposter.html?code=' + encodeURIComponent(currentCode || '');
          return;
        }
        renderAll();
        break;
      case 'draw_choices': {
        const r = msg.round != null ? msg.round : (game && game.round);
        const t = msg.turnIndex != null ? msg.turnIndex : (game && game.turnIndex);
        myChoices = Array.isArray(msg.choices) ? msg.choices : [];
        myChoicesKey = r != null && t != null ? `${r}:${t}` : '';
        myWord = null;
        myWordKey = '';
        renderAll();
        break;
      }
      case 'draw_word': {
        const r = msg.round != null ? msg.round : (game && game.round);
        const t = msg.turnIndex != null ? msg.turnIndex : (game && game.turnIndex);
        myWord = msg.word || '';
        myWordKey = r != null && t != null ? `${r}:${t}` : '';
        myChoices = [];
        myChoicesKey = '';
        renderAll();
        break;
      }
      case 'draw_snapshot':
        setStrokesSnapshot(msg.strokes || []);
        break;
      case 'draw_batch':
        applyItems(msg.items || [], true);
        break;
      case 'draw_event':
        if (msg.kind === 'correct') {
          if (msg.playerId === selfId) { playSound('correct_self'); spawnConfetti(45); }
          else playSound('correct_other');
        } else if (msg.kind === 'close') {
          playSound('close');
        }
        appendDrawEvent(msg);
        break;
      case 'draw_react':
        spawnReaction(msg.emoji || '🎉', msg.name || '');
        break;
      case 'chat':
        appendChat({ from: msg.from, fromId: msg.fromId, text: msg.text, at: msg.at });
        break;
      case 'system':
        appendSystem(msg.text);
        break;
      case 'left':
        clearSession();
        location.href = 'index.html';
        break;
      case 'error':
        toast(msg.message || 'حدث خطأ', true);
        break;
      case 'resume_failed':
        toast(msg.message || 'تعذر استعادة الجلسة', true);
        setTimeout(() => { location.href = 'index.html' + (currentCode ? '?code=' + encodeURIComponent(currentCode) : ''); }, 900);
        break;
    }
  }

  function applyGameState(g) {
    const prevGame = game;
    const wasFinished = prevGame && prevGame.type === 'draw' && prevGame.phase === 'finished';
    const hadActiveDraw = prevGame && prevGame.type === 'draw' && prevGame.active;
    const turnIdentity = g && g.type === 'draw' ? `${g.round}:${g.turnIndex}:${g.drawerId}` : 'none';
    if (turnIdentity !== lastTurnIdentity) {
      const prevTurn = lastTurnIdentity;
      lastTurnIdentity = turnIdentity;
      const turnKey = g && g.type === 'draw' ? `${g.round}:${g.turnIndex}` : '';
      if (myWordKey !== turnKey) { myWord = null; myWordKey = ''; }
      if (myChoicesKey !== turnKey) { myChoices = []; myChoicesKey = ''; }
      setStrokesSnapshot([]);
      if (prevTurn !== 'none' && hadActiveDraw && g && g.phase === 'choosing') playSound('turn');
    }
    game = g || { type: null, phase: 'lobby' };
    if (game.type === 'draw' && game.phase === 'finished' && !wasFinished) {
      playSound('win');
      spawnConfetti(140);
    }
  }

  // ---------- Rendering ----------
  function renderAll() {
    renderTop();
    renderWordAndPhase();
    renderHostControls();
    renderScoreBoard();
    renderChatHint();
    updateTimerUI();
  }

  function renderTop() {
    hostTag.style.display = isHost ? 'inline-block' : 'none';
    if (game && game.type === 'draw' && game.round) {
      roundChip.textContent = `الدورة: ${game.round}`;
      targetChip.textContent = `هدف النقاط: ${game.targetPoints}`;
    } else {
      roundChip.textContent = 'الدورة: —';
      targetChip.textContent = `هدف النقاط: ${game && game.targetPoints ? game.targetPoints : Number(targetPointsSelect.value)}`;
    }
  }

  function renderWordAndPhase() {
    const active = game && game.type === 'draw';
    const phase = active ? game.phase : 'idle';
    const isDrawer = active && game.drawerId === selfId;
    const iGuessed = active && Array.isArray(game.guessed) && game.guessed.includes(selfId);

    const turnKey = active ? `${game.round}:${game.turnIndex}` : '';
    const validChoices = myChoicesKey === turnKey || !myChoicesKey;
    const validWord = (myWordKey === turnKey || !myWordKey) && myWord;

    // Tools visible only to drawer while drawing
    drawTools.style.display = (phase === 'drawing' && isDrawer) ? 'block' : 'none';
    fillHint.style.display = (isFill && phase === 'drawing' && isDrawer) ? 'block' : 'none';

    // Word choices for drawer
    if (phase === 'choosing' && isDrawer && myChoices.length && validChoices) {
      wordChoicesBox.style.display = 'block';
      choicesGrid.innerHTML = '';
      myChoices.forEach(w => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn primary word-choice-btn';
        b.textContent = w;
        b.addEventListener('click', () => {
          wordChoicesBox.style.display = 'none';
          send({ type: 'draw_choose_word', word: w });
        });
        choicesGrid.appendChild(b);
      });
    } else {
      wordChoicesBox.style.display = 'none';
    }

    // Turn summary card
    if (phase === 'turn_end' && game.lastSummary) {
      const s = game.lastSummary;
      turnSummaryBox.style.display = 'block';
      const reasonText = s.reason === 'all_guessed'
        ? 'أحسنتم! خمّن الجميع الكلمة 🎯'
        : s.reason === 'drawer_left'
          ? 'غادر الرسام وتنتقل الكلمة للاعب التالي'
          : s.reason === 'no_word'
            ? 'لم يتم اختيار كلمة هذه الجولة'
            : 'انتهى الوقت ⏱️';
      const earnedHtml = (s.earned && s.earned.length)
        ? `<div class="earned-list">${s.earned.map(e => `<span class="earned-chip">+${e.points} ${esc(e.name)}${e.isDrawer ? ' (رسام)' : ''}</span>`).join('')}</div>`
        : '<div class="muted small-note" style="margin-top:6px;">لم يحصل أحد على نقاط هذه الجولة.</div>';
      turnSummaryBox.innerHTML = `
        <div class="ts-head">${reasonText}</div>
        <div class="ts-word">${esc(s.word)}</div>
        ${earnedHtml}`;
    } else {
      turnSummaryBox.style.display = 'none';
    }

    // Word banner + canvas overlay
    canvasOverlay.innerHTML = '';
    canvasOverlay.style.display = 'none';
    canvas.classList.toggle('canvas-locked', !(phase === 'drawing' && isDrawer));

    if (!active) {
      timerChip.textContent = '⏱️ بانتظار البدء';
      timerFill.style.width = '0%';
      wordBanner.innerHTML = `<div class="wb-title">🎨 لعبة الرسم والتخمين</div><p class="muted" style="margin:6px 0 0; line-height:1.8;">كل لاعب يأخذ دوره في الرسم والآخرون يخمّنون في الدردشة. أسرع تخمين يأخذ نقاطاً أعلى!</p>`;
      showCanvasOverlay('🎨', isHost ? 'اضغط "ابدأ لعبة ارسم وخمّن" عندما يكون الجميع جاهزين' : 'بانتظار المضيف لبدء اللعبة');
      return;
    }

    if (phase === 'choosing') {
      timerChip.textContent = '⏱️ اختيار الكلمة';
      wordBanner.innerHTML = `<div class="wb-label">الرسام الآن</div><div class="wb-title">✏️ ${esc(game.drawerName || '...')}</div><p class="muted" style="margin:4px 0 0;">${isDrawer ? 'اختر واحدة من الكلمات الثلاث بالأسفل' : 'الرسام يختار الكلمة الآن، استعد للتخمين!'}</p>`;
      if (!isDrawer) showCanvasOverlay('⏳', `${game.drawerName || 'الرسام'} يختار الكلمة...`);
    } else if (phase === 'drawing') {
      if (isDrawer) {
        wordBanner.innerHTML = `
          <div class="wb-label">كلمتك السرية (ارسمها الآن)</div>
          <div class="wb-secret-word">${esc(validWord ? myWord : '...')}</div>
          <p class="muted small-note" style="margin:4px 0 0;">لا تكتب الكلمة في الدردشة. حصل ${game.guessed ? game.guessed.length : 0} حتى الآن.</p>`;
      } else {
        const groups = Array.isArray(game.mask) ? game.mask : [];
        const maskHtml = groups.length
          ? groups.map(g => `<span class="mask-word">${g.map(ch => `<span class="mask-ch ${ch !== '_' ? 'revealed' : ''}">${esc(ch)}</span>`).join('')}</span>`).join('')
          : '<span class="muted">...</span>';
        wordBanner.innerHTML = `
          <div class="wb-label">خمّن الكلمة التي يرسمها ${esc(game.drawerName || '')}</div>
          <div class="word-mask" dir="rtl">${maskHtml}</div>`;
      }
    } else if (phase === 'turn_end') {
      wordBanner.innerHTML = `<div class="wb-label">الكلمة كانت</div><div class="wb-secret-word">${esc(game.word || '')}</div>`;
    } else if (phase === 'finished') {
      const names = (game.winners || []).map(id => {
        const p = players.find(x => x.id === id);
        return p ? p.name : 'لاعب';
      });
      const topScore = (game.winners && game.winners.length) ? (game.scores[game.winners[0]] || 0) : 0;
      const title = names.length ? `🏆 الفائز: ${esc(names.join(' و '))}` : '🏁 انتهت المباراة';
      const sub = game.finishReason === 'target'
        ? `وصل إلى ${game.targetPoints} نقطة أو أكثر!`
        : game.finishReason === 'not_enough_players'
          ? 'توقفت اللعبة لعدم وجود لاعبين كافيين.'
          : 'أعلى النقاط في النهاية';
      const mvpHtml = game.drawerMvp && game.drawerMvp.points > 0
        ? `<div><span class="mvp-line">🖌️ أفضل رسام: ${esc(game.drawerMvp.name)} (${game.drawerMvp.points} نقطة من الرسم)</span></div>`
        : '';
      wordBanner.innerHTML = `<div class="wb-label">${sub}</div><div class="wb-title winner-title">${title}</div>${topScore ? `<div class="wb-points">${topScore} نقطة</div>` : ''}${mvpHtml}`;
      if (isHost) showCanvasOverlay('🏆', 'انتهت المباراة — يمكنك بدء مباراة جديدة أو إنهاء اللعبة');
      else showCanvasOverlay('🏆', 'انتهت المباراة — بانتظار المضيف');
    }
  }

  function showCanvasOverlay(icon, text) {
    canvasOverlay.style.display = 'flex';
    canvasOverlay.innerHTML = `<div class="overlay-icon">${icon}</div><div class="overlay-text">${esc(text)}</div>`;
  }

  function renderHostControls() {
    const inDraw = game && game.type === 'draw';
    const finished = inDraw && game.phase === 'finished';
    hostStartBox.style.display = (isHost && (!inDraw || finished)) ? 'block' : 'none';
    hostActiveBox.style.display = (isHost && inDraw) ? 'block' : 'none';
    startDrawBtn.textContent = finished ? '🔄 مباراة جديدة بنفس الإعدادات' : '🎨 ابدأ لعبة ارسم وخمّن';
    endDrawBtn.textContent = finished ? 'إنهاء اللعبة والعودة للغرفة' : 'إنهاء لعبة الرسم';
    if (!isHost) {
      nonHostHint.textContent = finished
        ? 'انتهت المباراة! بانتظار المضيف لبدء مباراة جديدة أو العودة للغرفة.'
        : inDraw
          ? 'المضيف يدير اللعبة. استمتع بالرسم والتخمين!'
          : 'بانتظار المضيف لاختيار إعدادات اللعبة والبدء.';
    } else {
      nonHostHint.textContent = '';
    }
  }

  function renderScoreBoard() {
    const scores = (game && game.scores) || {};
    const target = (game && game.targetPoints) || Number(targetPointsSelect.value) || 80;
    const guessed = (game && game.guessed) || [];
    const drawerId = game && game.drawerId;
    const active = game && game.type === 'draw';

    const list = players.slice().sort((a, b) => {
      const sa = active ? (scores[a.id] || 0) : 0;
      const sb = active ? (scores[b.id] || 0) : 0;
      if (sb !== sa) return sb - sa;
      return a.name.localeCompare(b.name, 'ar');
    });

    const streaks = (active && game.streaks) || {};
    const mvpId = active && game.phase === 'finished' && game.drawerMvp ? game.drawerMvp.id : '';
    const sig = JSON.stringify([list.map(p => p.id + ':' + (scores[p.id] || 0)), drawerId, guessed, target, active, streaks, mvpId, game.phase]);
    if (sig === lastScoresSig) return;
    lastScoresSig = sig;

    scoreBoard.innerHTML = list.map((p, idx) => {
      const sc = active ? (scores[p.id] || 0) : 0;
      const pct = Math.max(0, Math.min(100, Math.round((sc / target) * 100)));
      const isDraw = active && p.id === drawerId && (game.phase === 'choosing' || game.phase === 'drawing');
      const didGuess = active && guessed.includes(p.id);
      const streakCount = (streaks[p.id] || 0) >= 2 && (game.phase === 'drawing' || game.phase === 'turn_end') ? streaks[p.id] : 0;
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
      const badges = [];
      if (isDraw) badges.push('<span class="s-tag s-draw">✏️ يرسم</span>');
      if (didGuess) badges.push('<span class="s-tag s-ok">✅ خمّن</span>');
      if (streakCount) badges.push(`<span class="s-tag s-streak">🔥 ستريك ×${streakCount}</span>`);
      if (mvpId && mvpId === p.id) badges.push('<span class="s-tag s-mvp">🖌️ أفضل رسام</span>');
      if (p.id === selfId) badges.push('<span class="s-tag s-me">أنت</span>');
      return `
        <div class="score-row${isDraw ? ' is-drawer' : ''}">
          <div class="score-top">
            <span class="score-name"><span class="rank">${medal}</span> ${esc(p.name)}</span>
            <span class="score-val">${sc}</span>
          </div>
          <div class="score-bar"><div class="score-bar-fill" style="width:${pct}%"></div></div>
          ${badges.length ? `<div class="s-tags">${badges.join('')}</div>` : ''}
        </div>`;
    }).join('') || '<div class="empty small-empty">لا يوجد لاعبون.</div>';
  }

  function renderChatHint() {
    const active = game && game.type === 'draw' && game.phase === 'drawing';
    const isDrawer = active && game.drawerId === selfId;
    const iGuessed = active && game.guessed && game.guessed.includes(selfId);
    if (isDrawer) {
      chatInput.placeholder = 'رسائلك أثناء الرسم تظهر للخمّنة فقط...';
      chatHint.textContent = '🔒 رسائلك تظهر فقط لك وللاعبين الذين خمّنوا بشكل صحيح (لا تحرق الكلمة!).';
    } else if (iGuessed) {
      chatInput.placeholder = 'خمّنت الكلمة! تحدث هنا بحرية...';
      chatHint.textContent = '🎉 خمّنت بشكل صحيح! رسائلك لا تظهر لمن لم يخمّن بعد حتى لا تحرق الكلمة.';
    } else if (active) {
      chatInput.placeholder = 'اكتب تخمينك هنا...';
      if (game.pointsMode === 'gartic') {
        chatHint.textContent = 'نقاط غارتك: كلما خمّنت أسرع أخذت نقاطاً أكثر (حتى 150)، والرسام يأخذ +15 عن كل لاعب يخمّن. ستريك متتالي = +2 مكافأة!';
      } else {
        chatHint.textContent = 'أول من يخمّن يحصل على 12 نقطة، الثاني 11، وهكذا. الرسام يأخذ 13 نقطة عند أول تخمين. خمّن في دورتين متتاليتين لتحصل على +2 ستريك!';
      }
    } else {
      chatInput.placeholder = 'اكتب رسالة...';
      chatHint.textContent = '';
    }
  }

  function updateTimerUI() {
    const active = game && game.type === 'draw';
    if (!active || !game.phaseEndsAt || (game.phase !== 'drawing' && game.phase !== 'choosing' && game.phase !== 'turn_end')) {
      if (game && game.phase === 'finished') timerChip.textContent = '🏆 انتهت المباراة';
      return;
    }
    const durationSec = game.phase === 'choosing' ? 12 : game.phase === 'turn_end' ? 6 : (game.turnSeconds || 60);
    const remainMs = Math.max(0, game.phaseEndsAt - Date.now());
    const sec = Math.ceil(remainMs / 1000);
    const pct = Math.max(0, Math.min(100, (remainMs / (durationSec * 1000)) * 100));
    timerChip.textContent = `⏱️ ${sec} ث`;
    timerChip.classList.toggle('timer-danger', game.phase === 'drawing' && sec <= 10);
    timerFill.style.width = pct + '%';
    timerFill.classList.toggle('low', game.phase === 'drawing' && sec <= 10);
  }

  setInterval(updateTimerUI, 250);

  // ---------- Feed / chat ----------
  function scrollLog() { chatLog.scrollTop = chatLog.scrollHeight; }

  function appendSystem(text) {
    const div = document.createElement('div');
    div.className = 'msg system';
    div.textContent = text;
    chatLog.appendChild(div);
    scrollLog();
  }

  function appendChat({ from, fromId, text, at }) {
    const me = fromId === selfId;
    const div = document.createElement('div');
    div.className = 'msg ' + (me ? 'me' : 'other');
    const time = new Date(at || Date.now()).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = `<div class="meta">${esc(from)} · ${time}</div><div class="body">${esc(text)}</div>`;
    chatLog.appendChild(div);
    scrollLog();
  }

  function appendDrawEvent(msg) {
    if (msg.kind === 'correct') {
      const div = document.createElement('div');
      div.className = 'msg guess-correct';
      const bonusHtml = msg.bonus > 0 ? ` <span class="streak-pill">🔥 ستريك +${msg.bonus}</span>` : '';
      div.innerHTML = `🎉 <strong>${esc(msg.name)}</strong> خمّن الكلمة الصحيحة! <span class="pts-pill">+${msg.points}</span>${bonusHtml}`;
      chatLog.appendChild(div);
    } else if (msg.kind === 'drawer_points') {
      const div = document.createElement('div');
      div.className = 'msg guess-bonus';
      const perTxt = msg.perGuesser ? ' (مكافأة عن خمّن جديد)' : '';
      div.innerHTML = `✏️ حصل الرسام <strong>${esc(msg.name)}</strong> على <span class="pts-pill">+${msg.points}</span> نقطة${perTxt}!`;
      chatLog.appendChild(div);
    } else if (msg.kind === 'close') {
      const div = document.createElement('div');
      div.className = 'msg guess-close';
      div.textContent = `👀 تخمينك «${msg.text}» قريب جداً من الكلمة!`;
      chatLog.appendChild(div);
    } else if (msg.kind === 'group_chat') {
      const div = document.createElement('div');
      const me = msg.fromId === selfId;
      div.className = 'msg group-only ' + (me ? 'me' : '');
      div.innerHTML = `<div class="meta">🔒 ${esc(msg.name)} · داخل مجموعة الخمّنة</div><div class="body">${esc(msg.text)}</div>`;
      chatLog.appendChild(div);
    } else if (msg.kind === 'guess') {
      appendChat({ from: msg.name, fromId: msg.fromId, text: msg.text, at: Date.now() });
      return;
    }
    scrollLog();
  }

  // ---------- Events ----------
  startDrawBtn.addEventListener('click', () => {
    if (!isHost) return;
    ensureAudio();
    send({
      type: 'start_draw',
      turnSeconds: Number(turnSecondsSelect.value),
      targetPoints: Number(targetPointsSelect.value),
      pointsMode: pointsModeSelect.value
    });
  });
  endDrawBtn.addEventListener('click', () => { if (isHost) send({ type: 'end_game' }); });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    send({ type: 'chat', text });
    chatInput.value = '';
    chatInput.focus();
  });

  // ---------- Sound, reactions, confetti ----------
  let audioCtx = null;
  function ensureAudio() {
    if (!soundOn) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch {}
  }

  function tone(freq, offset, dur, type, vol) {
    if (!audioCtx || !soundOn) return;
    try {
      const t0 = audioCtx.currentTime + (offset || 0);
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.1, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {}
  }

  function playSound(kind) {
    if (!soundOn) return;
    ensureAudio();
    if (!audioCtx) return;
    if (kind === 'correct_self') {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.085, 0.24, 'sine', 0.13));
    } else if (kind === 'correct_other') {
      tone(659.25, 0, 0.15, 'sine', 0.07);
      tone(783.99, 0.1, 0.18, 'sine', 0.07);
    } else if (kind === 'close') {
      tone(392, 0, 0.12, 'triangle', 0.08);
      tone(440, 0.11, 0.14, 'triangle', 0.08);
    } else if (kind === 'turn') {
      tone(587.33, 0, 0.11, 'triangle', 0.06);
      tone(783.99, 0.1, 0.14, 'triangle', 0.06);
    } else if (kind === 'win') {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, i * 0.11, 0.32, 'triangle', 0.12));
    }
  }

  function updateSoundBtn() {
    soundBtn.textContent = soundOn ? '🔊' : '🔇';
    soundBtn.title = soundOn ? 'الصوت مفعّل — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل';
  }

  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    try { localStorage.setItem('op_sound', soundOn ? '1' : '0'); } catch {}
    updateSoundBtn();
    if (soundOn) { ensureAudio(); playSound('correct_other'); }
  });
  document.addEventListener('pointerdown', () => { if (soundOn && audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); }, { passive: true });

  reactionsBar.querySelectorAll('.react-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const emoji = btn.dataset.emoji;
      if (!emoji) return;
      ensureAudio();
      send({ type: 'draw_react', emoji });
    });
  });

  function spawnReaction(emoji, name) {
    if (!reactionLayer) return;
    while (reactionLayer.children.length > 35) reactionLayer.removeChild(reactionLayer.firstChild);
    const bubble = document.createElement('div');
    bubble.className = 'reaction-bubble';
    bubble.style.left = (8 + Math.random() * 74) + '%';
    bubble.style.setProperty('--drift', Math.round((Math.random() - 0.5) * 90) + 'px');
    bubble.innerHTML = `<span class="rb-emoji">${esc(emoji)}</span>${name ? `<span class="rb-name">${esc(name)}</span>` : ''}`;
    reactionLayer.appendChild(bubble);
    setTimeout(() => { if (bubble.parentNode) bubble.parentNode.removeChild(bubble); }, 2400);
  }

  const confettiCtx = confettiCanvas ? confettiCanvas.getContext('2d') : null;
  const CONFETTI_COLORS = ['#ff6b7a', '#ffd166', '#4fd1a5', '#7c8cff', '#f77f00', '#e84393', '#00b4d8', '#b5e48c'];
  let confettiPieces = [];
  let confettiRunning = false;

  function resizeConfettiCanvas() {
    if (!confettiCanvas) return;
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  }
  window.addEventListener('resize', resizeConfettiCanvas);
  resizeConfettiCanvas();

  function spawnConfetti(count) {
    if (!confettiCanvas || !confettiCtx) return;
    if (confettiCanvas.width !== window.innerWidth || confettiCanvas.height !== window.innerHeight) resizeConfettiCanvas();
    const w = confettiCanvas.width, h = confettiCanvas.height;
    for (let i = 0; i < count; i++) {
      const originX = w * (0.2 + Math.random() * 0.6);
      confettiPieces.push({
        x: originX,
        y: h * (0.2 + Math.random() * 0.15),
        vx: (Math.random() - 0.5) * 13,
        vy: -5 - Math.random() * 8,
        size: 6 + Math.random() * 7,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.3,
        life: 0
      });
    }
    if (!confettiRunning) {
      confettiRunning = true;
      requestAnimationFrame(tickConfetti);
    }
  }

  function tickConfetti() {
    if (!confettiCtx || !confettiCanvas) { confettiRunning = false; return; }
    const w = confettiCanvas.width, h = confettiCanvas.height;
    confettiCtx.clearRect(0, 0, w, h);
    confettiPieces = confettiPieces.filter(p => {
      p.life++;
      p.vy += 0.28;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      return p.life < 190 && p.y < h + 40;
    });
    for (const p of confettiPieces) {
      confettiCtx.save();
      confettiCtx.translate(p.x, p.y);
      confettiCtx.rotate(p.rot);
      confettiCtx.fillStyle = p.color;
      confettiCtx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      confettiCtx.restore();
    }
    if (confettiPieces.length) requestAnimationFrame(tickConfetti);
    else {
      confettiCtx.clearRect(0, 0, w, h);
      confettiRunning = false;
    }
  }

  updateSoundBtn();
  buildTools();
  clearCanvasSurface();
  connect();
})();
