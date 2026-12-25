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
  const endGameBtn = $('endGameBtn');
  const gameArea = $('gameArea');
  const gameStatus = $('gameStatus');

  let ws = null;
  let selfId = null;
  let currentCode = null;
  let isHost = false;
  let serverInfo = { ips: [], port: location.port || 3000 };
  let game = { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0 };
  let myRole = null; // { role: 'imposter'|'crew', word: string|null, total: number, revealedLocal: boolean, acked: boolean }
  let lastAnswer = null;

  playerName.value = localStorage.getItem('op_name') || '';
  playerName.addEventListener('input', () => localStorage.setItem('op_name', playerName.value.trim()));

  function toast(msg, err) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function setConn(state, text) {
    connPill.className = 'conn-pill ' + (state || '');
    connText.textContent = text;
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = proto + '://' + location.host;
    setConn('', '???? ???????...');
    ws = new WebSocket(url);

    ws.onopen = () => setConn('ok', '???? ????????');
    ws.onclose = () => {
      setConn('bad', '????? ??????? - ????? ????????...');
      selfId = null;
      setTimeout(connect, 1500);
    };
    ws.onerror = () => setConn('bad', '????? ?? ???????');

    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      handle(msg);
    };
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    else toast('??? ???? ????????', true);
  }

  function handle(msg) {
    switch (msg.type) {
      case 'hello':
        selfId = msg.id;
        serverInfo = { ips: msg.ips || [], port: msg.port || serverInfo.port };
        selfInfo.textContent = '??????: #' + selfId;
        renderAddresses();
        break;
      case 'rooms':
        renderRooms(msg.rooms || []);
        break;
      case 'joined':
        currentCode = msg.code;
        isHost = !!msg.isHost;
        roomTitle.textContent = msg.roomName || '????';
        roomCodeDisplay.textContent = msg.code;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        setupCard.style.display = 'none';
        roomCard.style.display = 'block';
        chatLog.innerHTML = '';
        appendSystem('?????! ?? ???? ?????? ?????.');
        renderPlayers(msg.players || []);
        renderAddresses();
        game = msg.game || { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0 };
        myRole = null;
        renderGame();
        break;
      case 'players':
        renderPlayers(msg.players || []);
        break;
      case 'host_now':
        isHost = !!msg.isHost;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        if (isHost) toast('??? ???? ???? ??????');
        renderGame();
        break;
      case 'chat':
        appendChat(msg);
        break;
      case 'system':
        appendSystem(msg.text);
        break;
      case 'left':
        currentCode = null;
        isHost = false;
        myRole = null;
        game = { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0 };
        roomCard.style.display = 'none';
        setupCard.style.display = 'block';
        break;
      case 'error':
        toast(msg.message || '??? ???', true);
        break;
      case 'game_state':
        game = msg.game || game;
        renderGame();
        break;
      case 'imposter_role':
        myRole = { role: msg.role, word: msg.word || null, total: msg.total || 0, revealedLocal: false, acked: false };
        lastAnswer = null;
        game.type = 'imposter';
        game.phase = 'reveal';
        renderGame();
        break;
      case 'imposter_answer':
        game.phase = 'result';
        lastAnswer = { word: msg.word, imposterName: msg.imposterName, reason: msg.reason };
        renderImposterAnswer(lastAnswer.word, lastAnswer.imposterName, lastAnswer.reason);
        break;
    }
  }

  function renderRooms(rooms) {
    if (!rooms.length) {
      roomsList.innerHTML = '<div class="empty">?? ???? ??? ??????. ?? ??? ?? ???? ????!</div>';
      return;
    }
    roomsList.innerHTML = rooms.map(r => `
      <div class="room-item">
        <div class="rleft">
          <span class="badge-code">${esc(r.code)}</span>
          <div>
            <div class="rname">${esc(r.name)}</div>
            <div class="rmeta">${r.count} ????/??????</div>
          </div>
        </div>
        <button class="btn small" data-join="${esc(r.code)}">??????</button>
      </div>
    `).join('');
    roomsList.querySelectorAll('[data-join]').forEach(btn => {
      btn.addEventListener('click', () => {
        roomCode.value = btn.getAttribute('data-join');
        doJoin();
      });
    });
  }

  function renderPlayers(players) {
    playersCount.textContent = players.length;
    playersList.innerHTML = players.map(p => {
      const me = p.id === selfId;
      const tags = [];
      if (p.isHost) tags.push('<span class="ptag">????</span>');
      if (me) tags.push('<span class="ptag me">???</span>');
      return `<li><span class="pname">${esc(p.name)}</span><span>${tags.join(' ')}</span></li>`;
    }).join('');
  }

  function appendChat(msg) {
    const me = msg.fromId === selfId;
    const div = document.createElement('div');
    div.className = 'msg ' + (me ? 'me' : 'other');
    const time = new Date(msg.at || Date.now()).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = `<div class="meta">${esc(msg.from)} ? ${time}</div><div class="body">${esc(msg.text)}</div>`;
    chatLog.appendChild(div);
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  function appendSystem(text) {
    const div = document.createElement('div');
    div.className = 'msg system';
    div.textContent = text;
    chatLog.appendChild(div);
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  function needName() {
    const n = playerName.value.trim();
    if (!n) { toast('???? ???? ?????', true); playerName.focus(); return null; }
    localStorage.setItem('op_name', n);
    return n;
  }

  function doCreate() {
    const name = needName(); if (!name) return;
    const rn = roomName.value.trim() || '???? ???';
    send({ type: 'create_room', name, roomName: rn });
  }

  function doJoin() {
    const name = needName(); if (!name) return;
    const code = roomCode.value.trim().toUpperCase();
    if (!code) { toast('???? ??? ??????', true); roomCode.focus(); return; }
    send({ type: 'join_room', name, code });
  }

  function renderAddresses() {
    const pageUrl = location.origin + location.pathname;
    const ips = (serverInfo.ips || []).filter(x => x && x.address);
    ips.sort((a,b) => scoreIp(b.address) - scoreIp(a.address));
    const port = serverInfo.port || (location.port || '3000');
    const addrs = [];
    if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      addrs.push(pageUrl);
    }
    ips.forEach(i => {
      const u = `http://${i.address}:${port}/`;
      if (!addrs.includes(u)) addrs.push(u);
    });
    if (!addrs.length) addrs.push(pageUrl);

    addrList.innerHTML = addrs.map(a => `<div class="addr"><a href="${a}" target="_blank" rel="noopener">${esc(a)}</a></div>`).join('');

    const qrTarget = addrs[0];
    qrImg.style.display = 'none';
    const img = new Image();
    img.onload = () => { qrImg.src = img.src; qrImg.style.display = 'block'; };
    img.onerror = () => { qrImg.style.display = 'none'; };
    img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=0&data=' + encodeURIComponent(qrTarget);
  }

  function scoreIp(ip) {
    if (ip.startsWith('192.168.137.')) return 100;
    if (ip.startsWith('192.168.')) return 80;
    if (ip.startsWith('10.')) return 70;
    if (ip.startsWith('172.')) return 60;
    return 10;
  }

  function renderGame() {
    hostGameControls.style.display = isHost ? 'flex' : 'none';
    const active = game && game.type === 'imposter' && game.phase !== 'lobby';
    endGameBtn.style.display = (isHost && active) ? 'inline-flex' : 'none';
    startImposterBtn.textContent = (active || game.phase === 'result') ? '??? ???? ??????? ?????' : '??? ???? "?? ??????????"';

    if (!game || game.type === null || game.phase === 'lobby') {
      gameStatus.textContent = '???? ???? ?????';
      myRole = null;
      lastAnswer = null;
      gameArea.innerHTML = `
        <div class="game-lobby">
          <div class="game-card-promo">
            <div class="promo-icon">???</div>
            <div>
              <div class="promo-title">?? ??????????</div>
              <div class="promo-desc">?????? ???? ??? ??? ?????? ??????... ??? ???? ???? ?? ?????????! ?????? ????????.</div>
              <div class="promo-meta">3-12 ?????? ? ????? ?????</div>
            </div>
          </div>
          ${isHost ? '<div class="muted small-note">???? ???? ??????? ???? ??????.</div>' : '<div class="muted small-note">??????? ?????? ????? ??????.</div>'}
        </div>`;
      return;
    }

    if (game.type === 'imposter') {
      const total = game.playersCount || 0;
      const viewed = game.viewedCount || 0;
      gameStatus.textContent = game.phase === 'result' ? '????? ??????' : `?????? ?????: ${viewed} / ${total}`;

      if (game.phase === 'reveal') {
        const roleBox = myRole ? renderMyRoleCard() : `
          <div class="secret-card">
            <div class="small muted">?????? ????? ??????</div>
            <div class="secret-placeholder">?</div>
            <div class="muted">????? ?????? ??????? ????? ??? ???.</div>
          </div>`;
        gameArea.innerHTML = `
          <div class="imposter-wrap">
            <div class="progress-line">?????? ?????: <strong>${viewed}</strong> / ${total}</div>
            ${roleBox}
            <div class="game-actions">
              ${isHost ? '<button id="revealAnswerBtn" class="btn primary">??? ???? ????????? ???????</button>' : '<div class="muted small-note">?????? ????? ??????? ??? ??????.</div>'}
            </div>
          </div>`;
        bindImposterActions();
        return;
      }

      if (game.phase === 'result') {
        if (lastAnswer) renderImposterAnswer(lastAnswer.word, lastAnswer.imposterName, lastAnswer.reason);
        else gameArea.innerHTML = `<div class="imposter-wrap"><div class="muted">??????? ??? ???????...</div></div>`;
      }
    }
  }

  function renderMyRoleCard() {
    if (!myRole) return '';
    if (!myRole.revealedLocal) {
      return `
        <div class="secret-card">
          <div class="small muted">???? ????? (?? ?????? ????)</div>
          <div class="secret-placeholder">??</div>
          <button id="showRoleBtn" class="btn primary">???? ???? ????</button>
        </div>`;
    }
    if (myRole.role === 'imposter') {
      return `
        <div class="secret-card imposter">
          <div class="small muted">????</div>
          <div class="secret-word imposter-text">?? ??? ?????????!</div>
          <p class="muted" style="margin:8px 0 0">???? ????? ?????? ?? ?????? ???? ?? ????? ????.</p>
          <button id="hideRoleBtn" class="btn secondary" style="margin-top:14px;">????? ?????</button>
        </div>`;
    }
    return `
      <div class="secret-card crew">
        <div class="small muted">?????? ??????</div>
        <div class="secret-word">${esc(myRole.word || '')}</div>
        <p class="muted" style="margin:8px 0 0">???? ?? ?????? ???? ?? ?????? ??????? ?????? ?????????.</p>
        <button id="hideRoleBtn" class="btn secondary" style="margin-top:14px;">????? ?????</button>
      </div>`;
  }

  function bindImposterActions() {
    const show = document.getElementById('showRoleBtn');
    if (show) show.addEventListener('click', () => {
      if (!myRole) return;
      myRole.revealedLocal = true;
      if (!myRole.acked) { myRole.acked = true; send({ type: 'imposter_viewed' }); }
      renderGame();
    });
    const hide = document.getElementById('hideRoleBtn');
    if (hide) hide.addEventListener('click', () => {
      if (!myRole) return;
      myRole.revealedLocal = false;
      renderGame();
    });
    const revealBtn = document.getElementById('revealAnswerBtn');
    if (revealBtn) revealBtn.addEventListener('click', () => send({ type: 'reveal_imposter' }));
  }

  function renderImposterAnswer(word, imposterName, reason) {
    gameStatus.textContent = '????? ??????';
    const reasonNote = reason === 'left' ? '<p class="muted small-note">???? ????????? ????? ??????.</p>' : '';
    gameArea.innerHTML = `
      <div class="imposter-wrap">
        <div class="answer-card">
          <div class="big">??</div>
          <h3 style="margin:6px 0 10px">???????</h3>
          <div class="answer-word">${esc(word || '')}</div>
          <p class="answer-imposter">????????? ???: <strong>${esc(imposterName || '?')}</strong></p>
          ${reasonNote}
        </div>
        ${isHost ? '<div class="game-actions"><button id="newRoundBtn" class="btn primary">?? ???? ?????</button></div>' : '<div class="muted small-note">??????? ?????? ???? ???? ?????.</div>'}
      </div>`;
    const nr = document.getElementById('newRoundBtn');
    if (nr) nr.addEventListener('click', () => send({ type: 'new_imposter_round' }));
  }

  createBtn.addEventListener('click', doCreate);
  joinBtn.addEventListener('click', doJoin);
  refreshRooms.addEventListener('click', () => send({ type: 'list_rooms' }));
  leaveBtn.addEventListener('click', () => { send({ type: 'leave_room' }); currentCode = null; roomCard.style.display='none'; setupCard.style.display='block'; });
  copyCodeBtn.addEventListener('click', async () => {
    const code = roomCodeDisplay.textContent.trim();
    try { await navigator.clipboard.writeText(code); toast('?? ??? ?????: ' + code); }
    catch {
      const t = document.createElement('textarea'); t.value = code; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
      toast('?? ??? ?????: ' + code);
    }
  });

  startImposterBtn.addEventListener('click', () => {
    if (!isHost) return;
    if (game && game.type === 'imposter' && game.phase !== 'lobby') send({ type: 'new_imposter_round' });
    else send({ type: 'start_imposter' });
  });
  endGameBtn.addEventListener('click', () => { if (isHost) send({ type: 'end_game' }); });

  roomCode.addEventListener('input', () => { roomCode.value = roomCode.value.toUpperCase().replace(/[^A-Z0-9]/g,''); });
  roomCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
  playerName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { if (roomCode.value.trim()) doJoin(); } });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    send({ type: 'chat', text });
    chatInput.value = '';
    chatInput.focus();
  });

  connect();
})();
