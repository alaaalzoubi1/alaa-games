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

  let ws = null;
  let selfId = null;
  let currentCode = null;
  let isHost = false;
  let serverInfo = { ips: [], port: location.port || 3000 };

  // restore name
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
    setConn('', 'جارٍ الاتصال...');
    ws = new WebSocket(url);

    ws.onopen = () => setConn('ok', 'متصل بالسيرفر');
    ws.onclose = () => {
      setConn('bad', 'انقطع الاتصال - إعادة المحاولة...');
      selfId = null;
      setTimeout(connect, 1500);
    };
    ws.onerror = () => setConn('bad', 'مشكلة في الاتصال');

    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      handle(msg);
    };
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    else toast('غير متصل بالسيرفر', true);
  }

  function handle(msg) {
    switch (msg.type) {
      case 'hello':
        selfId = msg.id;
        serverInfo = { ips: msg.ips || [], port: msg.port || serverInfo.port };
        selfInfo.textContent = 'معرّفك: #' + selfId;
        renderAddresses();
        break;
      case 'rooms':
        renderRooms(msg.rooms || []);
        break;
      case 'joined':
        currentCode = msg.code;
        isHost = !!msg.isHost;
        roomTitle.textContent = msg.roomName || 'غرفة';
        roomCodeDisplay.textContent = msg.code;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        setupCard.style.display = 'none';
        roomCard.style.display = 'block';
        chatLog.innerHTML = '';
        appendSystem('أهلاً! تم دخول الغرفة بنجاح.');
        renderPlayers(msg.players || []);
        renderAddresses();
        break;
      case 'players':
        renderPlayers(msg.players || []);
        break;
      case 'host_now':
        isHost = !!msg.isHost;
        hostTag.style.display = isHost ? 'inline-block' : 'none';
        if (isHost) toast('أنت الآن مضيف الغرفة');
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
        roomCard.style.display = 'none';
        setupCard.style.display = 'block';
        break;
      case 'error':
        toast(msg.message || 'حدث خطأ', true);
        break;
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
            <div class="rmeta">${r.count} لاعب/لاعبين</div>
          </div>
        </div>
        <button class="btn small" data-join="${esc(r.code)}">انضمام</button>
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
      if (p.isHost) tags.push('<span class="ptag">مضيف</span>');
      if (me) tags.push('<span class="ptag me">أنت</span>');
      return `<li><span class="pname">${esc(p.name)}</span><span>${tags.join(' ')}</span></li>`;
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

  function needName() {
    const n = playerName.value.trim();
    if (!n) { toast('اكتب اسمك أولاً', true); playerName.focus(); return null; }
    localStorage.setItem('op_name', n);
    return n;
  }

  function doCreate() {
    const name = needName(); if (!name) return;
    const rn = roomName.value.trim() || 'غرفة لعب';
    send({ type: 'create_room', name, roomName: rn });
  }

  function doJoin() {
    const name = needName(); if (!name) return;
    const code = roomCode.value.trim().toUpperCase();
    if (!code) { toast('اكتب كود الغرفة', true); roomCode.focus(); return; }
    send({ type: 'join_room', name, code });
  }

  function renderAddresses() {
    const pageUrl = location.origin + location.pathname;
    const ips = (serverInfo.ips || []).filter(x => x && x.address);
    ips.sort((a,b) => scoreIp(b.address) - scoreIp(a.address));
    const port = serverInfo.port || (location.port || '3000');
    const addrs = [];
    // Public/hosted URL first (when not localhost)
    if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      addrs.push(pageUrl);
    }
    // Local network URLs (useful for LAN/hotspot mode)
    ips.forEach(i => {
      const u = `http://${i.address}:${port}/`;
      if (!addrs.includes(u)) addrs.push(u);
    });
    if (!addrs.length) addrs.push(pageUrl);

    addrList.innerHTML = addrs.map(a => `<div class="addr"><a href="${a}" target="_blank" rel="noopener">${esc(a)}</a></div>`).join('');

    // QR (needs internet to load the image; harmless if it fails)
    const qrTarget = addrs[0];
    qrImg.style.display = 'none';
    const img = new Image();
    img.onload = () => { qrImg.src = img.src; qrImg.style.display = 'block'; };
    img.onerror = () => { qrImg.style.display = 'none'; };
    img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=0&data=' + encodeURIComponent(qrTarget);
  }

  function scoreIp(ip) {
    if (ip.startsWith('192.168.137.')) return 100; // windows hotspot common
    if (ip.startsWith('192.168.')) return 80;
    if (ip.startsWith('10.')) return 70;
    if (ip.startsWith('172.')) return 60;
    return 10;
  }

  createBtn.addEventListener('click', doCreate);
  joinBtn.addEventListener('click', doJoin);
  refreshRooms.addEventListener('click', () => send({ type: 'list_rooms' }));
  leaveBtn.addEventListener('click', () => { send({ type: 'leave_room' }); currentCode = null; roomCard.style.display='none'; setupCard.style.display='block'; });
  copyCodeBtn.addEventListener('click', async () => {
    const code = roomCodeDisplay.textContent.trim();
    try { await navigator.clipboard.writeText(code); toast('تم نسخ الكود: ' + code); }
    catch {
      const t = document.createElement('textarea'); t.value = code; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
      toast('تم نسخ الكود: ' + code);
    }
  });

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
