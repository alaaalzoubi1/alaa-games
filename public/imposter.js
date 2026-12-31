(() => {
  const $ = (id) => document.getElementById(id);
  const roomTitle = $('roomTitle');
  const roomCodeDisplay = $('roomCodeDisplay');
  const playersList = $('playersList');
  const playersCount = $('playersCount');
  const chatLog = $('chatLog');
  const chatForm = $('chatForm');
  const chatInput = $('chatInput');
  const connPill = $('connPill');
  const connText = $('connText');
  const hostTag = $('hostTag');
  const selfInfo = $('selfInfo');
  const toastEl = $('toast');
  const hostGameControls = $('hostGameControls');
  const startImposterBtn = $('startImposterBtn');
  const revealAnswerBtn = $('revealAnswerBtn');
  const newRoundBtn = $('newRoundBtn');
  const endGameBtn = $('endGameBtn');
  const gameArea = $('gameArea');
  const gameStatus = $('gameStatus');
  const backLink = $('backLink');

  const LS_NAME = 'op_name';
  const LS_ROOM = 'op_room';
  let ws = null;
  let selfId = null;
  let currentCode = null;
  let isHost = false;
  let game = { type: null, phase: 'lobby', viewedCount: 0, playersCount: 0, lastAnswer: null };
  let myRole = null;
  let lastAnswer = null;

  function toast(msg, err) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function setConn(state, text) { connPill.className = 'conn-pill ' + (state || ''); connText.textContent = text; }
  function loadSession() { try { return JSON.parse(localStorage.getItem(LS_ROOM) || 'null'); } catch { return null; } }
  function saveSession(code, id, name) { localStorage.setItem(LS_ROOM, JSON.stringify({ code, id, name, at: Date.now() })); }
  function clearSession() { localStorage.removeItem(LS_ROOM); }
  function getName() { const s = loadSession(); return (s && s.name) || localStorage.getItem(LS_NAME) || ''; }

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
        selfInfo.textContent = 'المعرّف: #' + selfId;
        const s = loadSession();
        const qCode = new URLSearchParams(location.search).get('code');
        const code = (qCode || (s && s.code) || '').toUpperCase();
        const name = getName();
        if (!code || !name) {
          location.href = 'index.html' + (code ? '?code=' + encodeURIComponent(code) : '');
          return;
        }
        currentCode = code;
        roomCodeDisplay.textContent = code;
        backLink.href = 'index.html?code=' + encodeURIComponent(code);
        send({ type: 'resume_room', code, playerId: (s && s.id) || '', name });
        break;
      }
      case 'joined':
        currentCode = msg.code;
        isHost = !!msg.isHost;
        selfId = msg.selfId || selfId;
        roomTitle.textContent = msg.roomName || 'غرفة';
        roomCodeDisplay.textContent = msg.code;
        backLink.href = 'index.html?code=' + encodeURIComponent(msg.code);
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        renderPlayers(msg.players || []);
        game = msg.game || game;
        if (game && game.type === 'draw') {
          location.href = 'draw.html?code=' + encodeURIComponent(msg.code || currentCode || '');
          return;
        }
        saveSession(msg.code, selfId, getName());
        if (game.lastAnswer && game.phase === 'result') lastAnswer = game.lastAnswer;
        renderGame();
        break;
      case 'players':
        renderPlayers(msg.players || []);
        break;
      case 'host_now':
        isHost = !!msg.isHost;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        if (isHost) toast('أنت الآن مضيف الغرفة');
        renderGame();
        break;
      case 'chat':
        appendChat(msg);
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
      case 'game_state':
        game = msg.game || game;
        if (game && game.type === 'draw') {
          location.href = 'draw.html?code=' + encodeURIComponent(currentCode || '');
          return;
        }
        if (game.lastAnswer) lastAnswer = game.lastAnswer;
        if (game.phase === 'lobby') {
          myRole = null;
          lastAnswer = null;
        }
        renderGame();
        break;
      case 'imposter_role':
        myRole = { role: msg.role, word: msg.word || null, revealedLocal: false, acked: false };
        lastAnswer = null;
        game.type = 'imposter';
        game.phase = 'reveal';
        renderGame();
        break;
      case 'imposter_answer':
        game.phase = 'result';
        lastAnswer = { word: msg.word, imposterName: msg.imposterName, reason: msg.reason || null };
        renderGame();
        break;
    }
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

  function renderGame() {
    hostGameControls.style.display = isHost ? 'flex' : 'none';
    const active = game && game.type === 'imposter' && game.phase !== 'lobby';

    startImposterBtn.style.display = (!active) ? 'inline-flex' : 'none';
    revealAnswerBtn.style.display = (isHost && active && game.phase === 'reveal') ? 'inline-flex' : 'none';
    newRoundBtn.style.display = (isHost && active && game.phase === 'result') ? 'inline-flex' : 'none';
    endGameBtn.style.display = (isHost && active) ? 'inline-flex' : 'none';

    if (!active) {
      gameStatus.textContent = 'بانتظار بدء الجولة';
      gameArea.innerHTML = `
        <div class="secret-card">
          <div class="secret-placeholder">🕵️</div>
          <div class="secret-word" style="font-size:22px;">جاهزون؟</div>
          <p class="muted" style="margin:8px 0 0; line-height:1.8;">سيحصل الجميع على كلمة سرية واحدة، ما عدا لاعب واحد سيكون الإمبوستر.</p>
          ${isHost ? '<p class="muted small-note" style="margin-top:12px;">اضغط "ابدأ الجولة" عندما يكون الجميع جاهزين.</p>' : '<p class="muted small-note" style="margin-top:12px;">بانتظار المضيف لبدء الجولة.</p>'}
        </div>`;
      return;
    }

    if (game.phase === 'reveal') {
      const total = game.playersCount || 0;
      const viewed = game.viewedCount || 0;
      gameStatus.textContent = `تم الاطلاع: ${viewed} / ${total}`;
      const roleHtml = myRole ? renderMyRoleCard() : `
        <div class="secret-card">
          <div class="secret-placeholder">⏳</div>
          <div class="secret-word" style="font-size:20px;">بانتظار دورك</div>
          <p class="muted" style="margin:8px 0 0; line-height:1.8;">إذا انضممت بعد بدء الجولة، ستشارك في الجولة القادمة.</p>
        </div>`;
      gameArea.innerHTML = `
        <div class="imposter-wrap">
          <div class="progress-line">اللاعبون الذين اطلعوا على دورهم: <strong>${viewed}</strong> من <strong>${total}</strong></div>
          ${roleHtml}
          <div class="hint-box">بعد الاطلاع، أخفِ الدور ثم ناقشوا معاً. لا تقل الكلمة مباشرة.</div>
        </div>`;
      bindRoleActions();
      return;
    }

    if (game.phase === 'result') {
      gameStatus.textContent = 'انتهت الجولة';
      const a = lastAnswer || game.lastAnswer || {};
      const reason = a.reason === 'left' ? '<p class="muted small-note" style="margin-top:10px;">غادر الإمبوستر أثناء الجولة.</p>' : '';
      gameArea.innerHTML = `
        <div class="imposter-wrap">
          <div class="answer-card">
            <div class="big">🔎</div>
            <h3 style="margin:6px 0 10px">نتيجة الجولة</h3>
            <div class="muted small-note">الكلمة كانت</div>
            <div class="answer-word">${esc(a.word || '—')}</div>
            <p class="answer-imposter">الإمبوستر: <strong>${esc(a.imposterName || '؟')}</strong></p>
            ${reason}
          </div>
          ${isHost ? '<p class="muted small-note" style="text-align:center;">يمكنك بدء جولة جديدة أو إنهاء اللعبة.</p>' : '<p class="muted small-note" style="text-align:center;">بانتظار المضيف للجولة التالية.</p>'}
        </div>`;
    }
  }

  function renderMyRoleCard() {
    if (!myRole) return '';
    if (!myRole.revealedLocal) {
      return `
        <div class="secret-card tap-card" id="showRoleBtn" role="button" tabindex="0">
          <div class="small muted">اضغط لكشف دورك بسرية</div>
          <div class="secret-placeholder">🔒</div>
          <div class="btn primary btn-full" style="max-width:320px;">اكشف دوري</div>
          <p class="muted small-note" style="margin-top:10px;">لا تُظهر الشاشة للآخرين.</p>
        </div>`;
    }
    if (myRole.role === 'imposter') {
      return `
        <div class="secret-card imposter">
          <div class="small muted">دورك</div>
          <div class="secret-word imposter-text">أنت الإمبوستر 😈</div>
          <p class="muted" style="margin:8px 0 0; line-height:1.8;">لا تعرف الكلمة. حاول أن تندمج في النقاش دون أن ينكشف أمرك.</p>
          <button id="hideRoleBtn" class="btn secondary btn-full" style="margin-top:16px; max-width:320px;">إخفاء الدور</button>
        </div>`;
    }
    return `
      <div class="secret-card crew">
        <div class="small muted">الكلمة السرية</div>
        <div class="secret-word">${esc(myRole.word || '')}</div>
        <p class="muted" style="margin:8px 0 0; line-height:1.8;">تحدث عن الكلمة بتلميحات بدون أن تقولها مباشرة.</p>
        <button id="hideRoleBtn" class="btn secondary btn-full" style="margin-top:16px; max-width:320px;">إخفاء الدور</button>
      </div>`;
  }

  function bindRoleActions() {
    const show = $('showRoleBtn');
    if (show) {
      const reveal = () => {
        if (!myRole) return;
        myRole.revealedLocal = true;
        if (!myRole.acked) { myRole.acked = true; send({ type: 'imposter_viewed' }); }
        renderGame();
      };
      show.addEventListener('click', reveal);
      show.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reveal(); } });
    }
    const hide = $('hideRoleBtn');
    if (hide) hide.addEventListener('click', () => { if (!myRole) return; myRole.revealedLocal = false; renderGame(); });
  }

  startImposterBtn.addEventListener('click', () => { if (isHost) send({ type: 'start_imposter' }); });
  revealAnswerBtn.addEventListener('click', () => { if (isHost) send({ type: 'reveal_imposter' }); });
  newRoundBtn.addEventListener('click', () => { if (isHost) send({ type: 'new_imposter_round' }); });
  endGameBtn.addEventListener('click', () => { if (isHost) send({ type: 'end_game' }); });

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
