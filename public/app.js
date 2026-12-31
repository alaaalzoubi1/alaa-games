(() => {
  const $ = (id) => document.getElementById(id);
  const playerName = $('playerName');
  const roomName = $('roomName');
  const roomCode = $('roomCode');
  const createBtn = $('createBtn');
  const joinBtn = $('joinBtn');
  const roomsList = $('roomsList');
  const refreshRooms = $('refreshRooms');
  const setupCard = $('setupCard');
  const roomCard = $('roomCard');
  const roomTitle = $('roomTitle');
  const roomCodeDisplay = $('roomCodeDisplay');
  const playersList = $('playersList');
  const playersCount = $('playersCount');
  const chatLog = $('chatLog');
  const chatForm = $('chatForm');
  const chatInput = $('chatInput');
  const leaveBtn = $('leaveBtn');
  const connPill = $('connPill');
  const connText = $('connText');
  const hostTag = $('hostTag');
  const copyCodeBtn = $('copyCodeBtn');
  const addrList = $('addrList');
  const qrImg = $('qrImg');
  const selfInfo = $('selfInfo');
  const toastEl = $('toast');
  const hostGameControls = $('hostGameControls');
  const startImposterBtn = $('startImposterBtn');
  const startDrawBtn = $('startDrawBtn');
  const goGameLink = $('goGameLink');
  const gameStatus = $('gameStatus');
  const playerGameHint = $('playerGameHint');

  let ws = null;
  let selfId = null;
  let currentCode = null;
  let isHost = false;
  let serverInfo = { ips: [], port: location.port || 3000 };
  let game = { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0 };
  let pendingJoinCode = new URLSearchParams(location.search).get('code') || '';

  const LS_NAME = 'op_name';
  const LS_ROOM = 'op_room';
  playerName.value = localStorage.getItem(LS_NAME) || '';
  playerName.addEventListener('input', () => localStorage.setItem(LS_NAME, playerName.value.trim()));
  if (pendingJoinCode) roomCode.value = pendingJoinCode.toUpperCase();

  function toast(msg, err) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function setConn(state, text) { connPill.className = 'conn-pill ' + (state || ''); connText.textContent = text; }
  function saveSession(code, id, name) { localStorage.setItem(LS_ROOM, JSON.stringify({ code, id, name, at: Date.now() })); }
  function loadSession() { try { return JSON.parse(localStorage.getItem(LS_ROOM) || 'null'); } catch { return null; } }
  function clearSession() { localStorage.removeItem(LS_ROOM); }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    setConn('', 'جارٍ الاتصال...');
    ws = new WebSocket(proto + '://' + location.host);
    ws.onopen = () => setConn('ok', 'متصل');
    ws.onclose = () => { setConn('bad', 'انقطع الاتصال...'); selfId = null; setTimeout(connect, 1500); };
    ws.onerror = () => setConn('bad', 'مشكلة اتصال');
    ws.onmessage = (ev) => { let msg; try { msg = JSON.parse(ev.data); } catch { return; } handle(msg); };
  }
  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    else toast('غير متصل بالسيرفر', true);
  }

  function handle(msg) {
    switch (msg.type) {
      case 'hello': {
        selfId = msg.id;
        serverInfo = { ips: msg.ips || [], port: msg.port || serverInfo.port };
        selfInfo.textContent = 'المعرّف: #' + selfId;
        renderAddresses();
        const s = loadSession();
        if (s && s.code && s.id && s.name && !currentCode) {
          playerName.value = s.name;
          send({ type: 'resume_room', code: s.code, playerId: s.id, name: s.name });
        }
        break;
      }
      case 'rooms': renderRooms(msg.rooms || []); break;
      case 'joined':
        currentCode = msg.code;
        isHost = !!msg.isHost;
        selfId = msg.selfId || selfId;
        roomTitle.textContent = msg.roomName || 'غرفة';
        roomCodeDisplay.textContent = msg.code;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        setupCard.style.display = 'none';
        roomCard.style.display = 'block';
        chatLog.innerHTML = '';
        appendSystem('تم دخول الغرفة.');
        renderPlayers(msg.players || []);
        renderAddresses();
        game = msg.game || { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0 };
        saveSession(msg.code, selfId, playerName.value.trim());
        renderGame();
        break;
      case 'players': renderPlayers(msg.players || []); break;
      case 'host_now':
        isHost = !!msg.isHost;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        if (isHost) toast('أنت الآن مضيف الغرفة');
        renderGame();
        break;
      case 'chat': appendChat(msg); break;
      case 'system': appendSystem(msg.text); break;
      case 'left':
        currentCode = null; isHost = false;
        game = { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0 };
        roomCard.style.display = 'none'; setupCard.style.display = 'block';
        clearSession();
        break;
      case 'error': toast(msg.message || 'حدث خطأ', true); break;
      case 'resume_failed':
        clearSession();
        toast(msg.message || 'تعذر استعادة الجلسة', true);
        break;
      case 'game_state': {
        const prevType = game && game.type;
        game = msg.game || game;
        renderGame();
        if (game.type === 'draw' && prevType !== 'draw') {
          location.href = 'draw.html?code=' + encodeURIComponent(currentCode || '');
        } else if (game.type === 'imposter' && game.phase !== 'lobby') {
          maybeGoToGamePage();
        }
        break;
      }
      case 'imposter_role':
        game.type = 'imposter'; game.phase = 'reveal';
        maybeGoToGamePage();
        break;
    }
  }

  function maybeGoToGamePage() {
    const here = location.pathname.toLowerCase();
    if (here.endsWith('imposter.html')) return;
    if (currentCode && game.type === 'imposter' && (game.phase === 'reveal' || game.phase === 'result')) {
      location.href = 'imposter.html?code=' + encodeURIComponent(currentCode);
    }
  }

  function renderRooms(rooms) {
    if (!rooms.length) {
      roomsList.innerHTML = '<div class="empty">لا توجد غرف حالياً. كن أول من ينشئ غرفة!</div>';
      return;
    }
    roomsList.innerHTML = rooms.map(r => `
      <div class="room-item">
        <div class="rleft">
          <span class="badge-code">${esc(r.code)}</span>
          <div>
            <div class="rname">${esc(r.name)}</div>
            <div class="rmeta">${r.count} لاعب</div>
          </div>
        </div>
        <button class="btn small" data-join="${esc(r.code)}">انضمام</button>
      </div>`).join('');
    roomsList.querySelectorAll('[data-join]').forEach(btn => {
      btn.addEventListener('click', () => { roomCode.value = btn.getAttribute('data-join'); doJoin(); });
    });
  }

  function renderPlayers(players) {
    playersCount.textContent = players.length;
    playersList.innerHTML = players.map(p => {
      const me = p.id === selfId;
      const tags = [];
      if (p.isHost) tags.push('<span class="ptag">مضيف</span>');
      if (me) tags.push('<span class="ptag me">أنت</span>');
      return `<li><span class="pname">${esc(p.name)}</span><span class="ptags">${tags.join(' ')}</span></li>`;
    }).join('');
  }

  function appendChat(msg) {
    const me = msg.fromId === selfId;
    const div = document.createElement('div');
    div.className = 'msg ' + (me ? 'me' : 'other');
    const time = new Date(msg.at || Date.now()).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = `<div class="meta">${esc(msg.from)} · ${time}</div><div class="body">${esc(msg.text)}</div>`;
    chatLog.appendChild(div); chatLog.scrollTop = chatLog.scrollHeight;
  }
  function appendSystem(text) {
    const div = document.createElement('div');
    div.className = 'msg system'; div.textContent = text;
    chatLog.appendChild(div); chatLog.scrollTop = chatLog.scrollHeight;
  }

  function needName() {
    const n = playerName.value.trim();
    if (!n) { toast('اكتب اسمك أولاً', true); playerName.focus(); return null; }
    localStorage.setItem(LS_NAME, n); return n;
  }
  function doCreate() { const name = needName(); if (!name) return; send({ type: 'create_room', name, roomName: roomName.value.trim() || 'غرفة لعب' }); }
  function doJoin() {
    const name = needName(); if (!name) return;
    const code = roomCode.value.trim().toUpperCase();
    if (!code) { toast('اكتب كود الغرفة', true); roomCode.focus(); return; }
    send({ type: 'join_room', name, code });
  }

  function renderAddresses() {
    const pageUrl = location.origin + location.pathname.replace(/[^/]*$/, '');
    const ips = (serverInfo.ips || []).filter(x => x && x.address);
    ips.sort((a,b) => scoreIp(b.address) - scoreIp(a.address));
    const port = serverInfo.port || (location.port || '3000');
    const addrs = [];
    if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') addrs.push(pageUrl);
    ips.forEach(i => { const u = `http://${i.address}:${port}/`; if (!addrs.includes(u)) addrs.push(u); });
    if (!addrs.length) addrs.push(pageUrl);
    addrList.innerHTML = addrs.map(a => `<div class="addr"><a href="${a}" target="_blank" rel="noopener">${esc(a)}</a></div>`).join('');
    const qrTarget = addrs[0];
    qrImg.style.display = 'none';
    const img = new Image();
    img.onload = () => { qrImg.src = img.src; qrImg.style.display = 'block'; };
    img.onerror = () => { qrImg.style.display = 'none'; };
    img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=0&data=' + encodeURIComponent(qrTarget);
  }
  function scoreIp(ip) { if (ip.startsWith('192.168.137.')) return 100; if (ip.startsWith('192.168.')) return 80; if (ip.startsWith('10.')) return 70; if (ip.startsWith('172.')) return 60; return 10; }

  function renderGame() {
    hostGameControls.style.display = isHost ? 'flex' : 'none';
    const drawActive = game && game.type === 'draw';
    const imposterActive = game && game.type === 'imposter' && game.phase !== 'lobby';

    startImposterBtn.style.display = 'block';
    startDrawBtn.style.display = 'block';

    if (drawActive) {
      gameStatus.textContent = game.phase === 'finished' ? 'انتهت مباراة الرسم' : 'لعبة ارسم وخمّن جارية';
      const drawUrl = 'draw.html?code=' + encodeURIComponent(currentCode || '');
      goGameLink.style.display = 'inline-flex';
      goGameLink.href = drawUrl;
      goGameLink.textContent = 'الدخول إلى صفحة ارسم وخمّن';
      playerGameHint.textContent = 'لعبة الرسم جارية الآن. افتح صفحة الرسم للمشاركة.';
      startImposterBtn.style.display = 'none';
      startDrawBtn.textContent = '🎨 فتح صفحة لعبة ارسم وخمّن';
      startDrawBtn.onclick = () => { location.href = drawUrl; };
      return;
    }

    if (imposterActive) {
      gameStatus.textContent = game.phase === 'result' ? 'انتهت الجولة' : 'لعبة الإمبوستر جارية';
      goGameLink.style.display = 'inline-flex';
      goGameLink.href = 'imposter.html?code=' + encodeURIComponent(currentCode || '');
      goGameLink.textContent = 'الدخول إلى صفحة من الإمبوستر؟';
      playerGameHint.textContent = 'لعبة الإمبوستر جارية. ادخل صفحة اللعبة.';
      startImposterBtn.textContent = 'فتح صفحة الإمبوستر';
      startImposterBtn.onclick = () => { location.href = goGameLink.href; };
      startDrawBtn.textContent = '🎨 ابدأ لعبة ارسم وخمّن';
      startDrawBtn.onclick = () => toast('أنهِ لعبة الإمبوستر أولاً قبل بدء لعبة أخرى', true);
      return;
    }

    gameStatus.textContent = 'اختر لعبة';
    goGameLink.style.display = 'none';
    playerGameHint.textContent = isHost ? 'اختر لعبة واضغط ابدأ (الإمبوستر 3+ لاعبين، ارسم وخمّن لاعبان فأكثر).' : 'بانتظار المضيف لاختيار اللعبة.';
    startImposterBtn.textContent = 'ابدأ لعبة من الإمبوستر؟';
    startImposterBtn.onclick = () => { if (isHost) send({ type: 'start_imposter' }); };
    startDrawBtn.textContent = '🎨 ابدأ لعبة ارسم وخمّن';
    startDrawBtn.onclick = () => { if (isHost) send({ type: 'start_draw', turnSeconds: 60, targetPoints: 80 }); };
  }

  createBtn.addEventListener('click', doCreate);
  joinBtn.addEventListener('click', doJoin);
  refreshRooms.addEventListener('click', () => send({ type: 'list_rooms' }));
  leaveBtn.addEventListener('click', () => { send({ type: 'leave_room' }); currentCode = null; roomCard.style.display='none'; setupCard.style.display='block'; clearSession(); });
  copyCodeBtn.addEventListener('click', async () => {
    const code = roomCodeDisplay.textContent.trim();
    try { await navigator.clipboard.writeText(code); toast('تم نسخ الكود: ' + code); }
    catch { const t = document.createElement('textarea'); t.value = code; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('تم نسخ الكود: ' + code); }
  });
  roomCode.addEventListener('input', () => { roomCode.value = roomCode.value.toUpperCase().replace(/[^A-Z0-9]/g,''); });
  roomCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
  playerName.addEventListener('keydown', (e) => { if (e.key === 'Enter' && roomCode.value.trim()) doJoin(); });
  chatForm.addEventListener('submit', (e) => { e.preventDefault(); const text = chatInput.value.trim(); if (!text) return; send({ type: 'chat', text }); chatInput.value = ''; chatInput.focus(); });

  connect();
})();
