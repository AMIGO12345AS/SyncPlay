/* ================================================
   SyncPlay — Main Application Controller
   ================================================ */
(() => {
  'use strict';

  /* ---------- Globals ---------- */
  let ytPlayer;          // YouTubePlayer
  let peerMgr;           // PeerManager
  let syncEngine;        // SyncEngine

  let queue = [];        // [{ videoId, title }]
  let currentIndex = -1;
  let isHost = false;
  let deviceList = [];
  let chatUnread = 0;
  let activeTab = 'queue';
  let syncBroadcastTimer = null;
  let progressTimer = null;
  let isSeeking = false;
  let userInteracted = false; // iOS audio unlock flag
  let resyncIntervalId = null; // clock re-sync interval
  let currentLoadedVideoId = null; // track what video is loaded on client
  let roomEventsWired = false; // prevent duplicate listeners
  let wakeLock = null;
  let silentAudioEl = null;
  
  let lastYtTime = 0;
  let lastYtTimestamp = 0;

  function getSmoothTime() {
    if (!ytPlayer || !ytPlayer.ready) return 0;
    const ytTime = ytPlayer.getCurrentTime();
    const now = Date.now();
    
    if (ytTime !== lastYtTime) {
      lastYtTime = ytTime;
      lastYtTimestamp = now;
      return ytTime;
    }
    
    if (ytPlayer.isPlaying()) {
      return ytTime + (now - lastYtTimestamp) / 1000;
    }
    return ytTime;
  }

  /* ---------- DOM Cache ---------- */
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const dom = {
    screenHome: $('#screen-home'),
    screenRoom: $('#screen-room'),
    // Home
    hostName: $('#host-name'),
    guestName: $('#guest-name'),
    roomCodeInput: $('#room-code-input'),
    btnCreate: $('#btn-create'),
    btnJoin: $('#btn-join'),
    // Room header
    roomCodeText: $('#room-code-text'),
    syncIndicator: $('#sync-indicator'),
    syncText: $('#sync-text'),
    deviceCount: $('#device-count'),
    btnLeave: $('#btn-leave'),
    btnShare: $('#btn-share'),
    btnManualSync: $('#btn-manual-sync'),
    // Player
    playerOverlay: $('#player-overlay'),
    visualizer: $('#visualizer'),
    trackTitle: $('#track-title'),
    // Progress
    timeCurrent: $('#time-current'),
    timeTotal: $('#time-total'),
    progressBar: $('#progress-bar'),
    progressFill: $('#progress-fill'),
    progressBuffered: $('#progress-buffered'),
    progressThumb: $('#progress-thumb'),
    // Controls
    btnPrev: $('#btn-prev'),
    btnPlay: $('#btn-play'),
    playIcon: $('#play-icon'),
    btnNext: $('#btn-next'),
    btnVolume: $('#btn-volume'),
    volumeIcon: $('#volume-icon'),
    volumeSlider: $('#volume-slider'),
    // URL
    urlInput: $('#url-input'),
    btnAdd: $('#btn-add'),
    // Tabs
    tabBtns: $$('.tab-btn'),
    tabQueue: $('#tab-queue'),
    tabDevices: $('#tab-devices'),
    tabChat: $('#tab-chat'),
    queueList: $('#queue-list'),
    queueEmpty: $('#queue-empty'),
    deviceListEl: $('#device-list'),
    chatMessages: $('#chat-messages'),
    chatEmpty: $('#chat-empty'),
    chatInput: $('#chat-input'),
    btnSend: $('#btn-send'),
    chatBadge: $('#chat-badge'),
    // Share modal
    shareModal: $('#share-modal'),
    shareRoomCode: $('#share-room-code'),
    qrCanvas: $('#qr-canvas'),
    btnCopyCode: $('#btn-copy-code'),
    btnCloseModal: $('#btn-close-modal'),
    // Loading
    loadingOverlay: $('#loading-overlay'),
    loadingText: $('#loading-text'),
    // Toast
    toastContainer: $('#toast-container'),
  };

  /* ================================================
     UTILITIES
     ================================================ */
  function toast(msg, type = 'info', duration = 3000) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    dom.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.animation = 'toast-out 0.3s ease-in forwards';
      setTimeout(() => el.remove(), 300);
    }, duration);
  }

  function showLoading(text = 'Connecting...') {
    dom.loadingText.textContent = text;
    dom.loadingOverlay.classList.remove('hidden');
  }

  function hideLoading() {
    dom.loadingOverlay.classList.add('hidden');
  }

  function showScreen(name) {
    dom.screenHome.classList.toggle('active', name === 'home');
    dom.screenRoom.classList.toggle('active', name === 'room');
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    sec = Math.floor(sec);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function formatCode(code) {
    return code.slice(0, 3) + ' ' + code.slice(3);
  }

  /* ================================================
     QR CODE — Simple canvas generator (no lib needed)
     ================================================ */
  function drawQR(canvas, text) {
    // We'll use a free API to generate QR as image
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#1a1a2e';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 10, 10, canvas.width - 20, canvas.height - 20);
    };
    img.onerror = () => {
      // Fallback: just show text
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#1a1a2e';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#818cf8';
      ctx.font = 'bold 28px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatCode(text), canvas.width / 2, canvas.height / 2);
    };
    img.src = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(text)}&bgcolor=1a1a2e&color=818cf8&format=png`;
  }

  /* ================================================
     iOS AUTOPLAY UNLOCK OVERLAY
     ================================================ */
  function showPlayUnlockOverlay() {
    dom.playerOverlay.innerHTML = `
      <span class="material-icons-round" style="font-size:52px; color:var(--accent-light);">touch_app</span>
      <p style="color:var(--text-secondary); font-size:0.9rem; font-weight:600;">Tap to start playback</p>
    `;
    dom.playerOverlay.classList.add('active');
    dom.playerOverlay.style.cursor = 'pointer';

    const handler = () => {
      unlockAudio();
      userInteracted = true;
      ytPlayer.play();
      hidePlayUnlockOverlay();
      dom.playerOverlay.removeEventListener('click', handler);
      dom.playerOverlay.removeEventListener('touchstart', handler);
    };
    dom.playerOverlay.addEventListener('click', handler);
    dom.playerOverlay.addEventListener('touchstart', handler, { once: true });
  }

  function hidePlayUnlockOverlay() {
    dom.playerOverlay.classList.remove('active');
    dom.playerOverlay.style.cursor = '';
    // Restore default overlay content
    dom.playerOverlay.innerHTML = `
      <span class="material-icons-round">play_circle</span>
      <p>Paste a YouTube URL below to start</p>
    `;
  }

  /* ================================================
     INIT
     ================================================ */
  async function initPlayer() {
    ytPlayer = new YouTubePlayer('youtube-player');
    await ytPlayer.init();

    ytPlayer.onStateChange((state) => {
      updatePlayButton();
      updateVisualizer();

      if (isHost) {
        // Broadcast state change
        broadcastState();

        // Auto-play next when ended
        if (state === YouTubePlayer.ENDED) {
          playNext();
        }
      }
    });

    ytPlayer.onError((code) => {
      console.warn('YT error:', code);
      toast('Video error — skipping', 'error');
      if (isHost) {
        setTimeout(() => playNext(), 1500);
      }
    });
  }

  /* ================================================
     HOST LOGIC
     ================================================ */

  function startSyncBroadcast() {
    if (syncBroadcastTimer) clearInterval(syncBroadcastTimer);
    syncBroadcastTimer = setInterval(() => {
      if (isHost) broadcastState();
    }, 1000); // broadcast every 1s
  }

  function broadcastState() {
    if (!peerMgr || !peerMgr.isHost) return;

    const playing = ytPlayer.isPlaying();
    const msg = {
      type: 'sync-state',
      currentTime: ytPlayer.getCurrentTime(),
      timestamp: Date.now(),
      playing,
      videoId: queue[currentIndex]?.videoId || null,
      queueIndex: currentIndex,
    };
    peerMgr.broadcast(msg);
  }

  function broadcastQueue() {
    if (!peerMgr || !peerMgr.isHost) return;
    peerMgr.broadcast({
      type: 'queue-update',
      queue,
      currentIndex,
    });
  }

  /* ================================================
     CLIENT SYNC LOGIC
     ================================================ */

  async function startClientSync() {
    syncEngine = new SyncEngine();

    // Clock sync
    updateSyncIndicator('warning', 'Syncing...');
    const pingSender = peerMgr.createPingSender();
    await syncEngine.performClockSync(pingSender);
    updateSyncIndicator('good', 'Synced');
    toast(`Synced (RTT: ${Math.round(syncEngine.roundTrip)}ms)`, 'success');

    // Quality indicator
    syncEngine.onQualityChange = (quality) => {
      if (quality === 'good') updateSyncIndicator('good', 'Synced');
      else if (quality === 'ok') updateSyncIndicator('warning', 'Adjusting');
      else updateSyncIndicator('error', 'Drifting');
    };

    // Show manual sync button for clients
    dom.btnManualSync.classList.remove('hidden');

    // Re-sync clock every 30s (store ID so we can clear on leave)
    resyncIntervalId = setInterval(async () => {
      try {
        await syncEngine.performClockSync(pingSender, 3);
      } catch { /* ignore */ }
    }, 30000);
  }

  function handleSyncState(state) {
    if (!syncEngine) return;
    syncEngine.updateHostState(state);

    // If video changed, load it
    if (state.videoId && queue[state.queueIndex]?.videoId !== state.videoId) {
      // We'll get the queue update separately
    }

    // If we're not playing and host is playing, start
    if (state.playing && ytPlayer.isPaused()) {
      if (!userInteracted) {
        // iOS blocks autoplay without user gesture — show tap overlay
        showPlayUnlockOverlay();
      } else {
        ytPlayer.play();
        // Sync to exact time when starting playback
        const expected = syncEngine.getExpectedHostTime();
        if (expected !== null) ytPlayer.seekTo(expected, true);
      }
    } else if (!state.playing && ytPlayer.isPlaying()) {
      ytPlayer.pause();
      ytPlayer.seekTo(state.currentTime, true); // Sync exactly on pause
    }
  }

  /* ================================================
     QUEUE MANAGEMENT
     ================================================ */

  async function addToQueue(url) {
    const videoId = YouTubePlayer.extractVideoId(url);
    if (!videoId) {
      toast('Invalid YouTube URL', 'error');
      return;
    }

    // Check duplicates
    if (queue.some((q) => q.videoId === videoId)) {
      toast('Already in queue', 'warning');
      return;
    }

    toast('Adding to queue...', 'info', 1500);
    const title = await YouTubePlayer.fetchTitle(videoId);

    queue.push({ videoId, title });
    renderQueue();

    if (isHost) {
      broadcastQueue();
      // Auto-play if first track
      if (queue.length === 1) {
        playTrack(0);
      }
    } else {
      // Send add request to host
      peerMgr.sendToHost({ type: 'add-to-queue', videoId, title });
    }

    toast(`Added: ${title}`, 'success');
    dom.urlInput.value = '';
  }

  function playTrack(index) {
    if (index < 0 || index >= queue.length) return;
    currentIndex = index;
    const track = queue[currentIndex];

    currentLoadedVideoId = track.videoId;
    ytPlayer.loadVideo(track.videoId);
    dom.trackTitle.textContent = track.title;
    dom.playerOverlay.classList.remove('active');
    renderQueue();

    if (isHost) {
      setTimeout(() => broadcastState(), 500);
      broadcastQueue();
    }
  }

  function playNext() {
    if (currentIndex < queue.length - 1) {
      playTrack(currentIndex + 1);
    }
  }

  function playPrev() {
    if (currentIndex > 0) {
      playTrack(currentIndex - 1);
    } else if (currentIndex === 0) {
      ytPlayer.seekTo(0);
      if (isHost) broadcastState();
    }
  }

  function removeFromQueue(index) {
    if (index < 0 || index >= queue.length) return;

    const wasPlaying = index === currentIndex;
    queue.splice(index, 1);

    if (wasPlaying) {
      if (queue.length === 0) {
        currentIndex = -1;
        dom.trackTitle.textContent = 'No track playing';
        dom.playerOverlay.classList.add('active');
        ytPlayer.pause();
      } else {
        currentIndex = Math.min(index, queue.length - 1);
        playTrack(currentIndex);
      }
    } else if (index < currentIndex) {
      currentIndex--;
    }

    renderQueue();
    if (isHost) broadcastQueue();
  }

  /* ================================================
     UI RENDERING
     ================================================ */

  function renderQueue() {
    if (queue.length === 0) {
      dom.queueList.innerHTML = '';
      dom.queueList.appendChild(dom.queueEmpty);
      dom.queueEmpty.style.display = '';
      return;
    }
    dom.queueEmpty.style.display = 'none';

    // Keep empty state hidden, render items
    let html = '';
    queue.forEach((track, i) => {
      const playing = i === currentIndex ? ' playing' : '';
      html += `
        <div class="queue-item${playing}" data-index="${i}">
          <span class="queue-num">${i === currentIndex ? '▶' : i + 1}</span>
          <span class="queue-title">${escapeHtml(track.title)}</span>
          <button class="queue-remove" data-index="${i}" title="Remove">
            <span class="material-icons-round">close</span>
          </button>
        </div>`;
    });
    dom.queueList.innerHTML = html;

    // Click to play
    dom.queueList.querySelectorAll('.queue-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.queue-remove')) return;
        const idx = parseInt(el.dataset.index);
        if (isHost) {
          playTrack(idx);
        } else {
          peerMgr.sendToHost({ type: 'request-play', index: idx });
        }
      });
    });

    // Remove buttons
    dom.queueList.querySelectorAll('.queue-remove').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.index);
        if (isHost) {
          removeFromQueue(idx);
        } else {
          peerMgr.sendToHost({ type: 'remove-from-queue', index: idx });
        }
      });
    });
  }

  function renderDeviceList(devices) {
    deviceList = devices || [];
    dom.deviceCount.textContent = deviceList.length;

    let html = '';
    deviceList.forEach((d) => {
      const initials = d.name.slice(0, 2).toUpperCase();
      const pingClass = d.ping > 200 ? ' slow' : '';
      const pingText = d.role === 'Host' ? 'Host' : (d.ping ? `${d.ping}ms` : '—');
      html += `
        <div class="device-item">
          <div class="device-avatar">${initials}</div>
          <div class="device-info">
            <div class="device-name">${escapeHtml(d.name)}</div>
            <div class="device-role">${d.role}</div>
          </div>
          <div class="device-ping${pingClass}">${pingText}</div>
        </div>`;
    });
    dom.deviceListEl.innerHTML = html;
  }

  function addChatMessage(sender, text, outgoing = false, system = false) {
    dom.chatEmpty.style.display = 'none';

    const el = document.createElement('div');
    if (system) {
      el.className = 'chat-msg system';
      el.textContent = text;
    } else {
      el.className = `chat-msg ${outgoing ? 'outgoing' : 'incoming'}`;
      el.innerHTML = `<div class="msg-sender">${escapeHtml(sender)}</div><div class="msg-text">${escapeHtml(text)}</div>`;
    }

    dom.chatMessages.appendChild(el);
    dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;

    // Badge if not on chat tab
    if (activeTab !== 'chat' && !outgoing) {
      chatUnread++;
      dom.chatBadge.textContent = chatUnread;
      dom.chatBadge.classList.remove('hidden');
    }
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  /* ---------- Player UI Updates ---------- */

  function updatePlayButton() {
    const playing = ytPlayer.isPlaying();
    dom.playIcon.textContent = playing ? 'pause' : 'play_arrow';
  }

  function updateVisualizer() {
    const playing = ytPlayer.isPlaying();
    dom.visualizer.classList.toggle('hidden', !playing);
  }

  function updateSyncIndicator(quality, text) {
    dom.syncIndicator.className = 'sync-indicator';
    if (quality === 'warning') dom.syncIndicator.classList.add('warning');
    else if (quality === 'error' || quality === 'bad') dom.syncIndicator.classList.add('error');
    dom.syncText.textContent = text;
  }

  function startProgressUpdates() {
    if (progressTimer) clearInterval(progressTimer);
    progressTimer = setInterval(() => {
      if (isSeeking) return;
      const cur = ytPlayer.getCurrentTime();
      const dur = ytPlayer.getDuration();
      const pct = dur > 0 ? (cur / dur) * 100 : 0;
      const buf = ytPlayer.getVideoLoadedFraction() * 100;

      dom.timeCurrent.textContent = formatTime(cur);
      dom.timeTotal.textContent = formatTime(dur);
      dom.progressFill.style.width = pct + '%';
      dom.progressThumb.style.left = pct + '%';
      dom.progressBuffered.style.width = buf + '%';
    }, 250);
  }

  /* ================================================
     PROGRESS BAR INTERACTION
     ================================================ */

  function setupProgressBar() {
    let dragging = false;

    function seekToPosition(e) {
      const rect = dom.progressBar.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      let pct = (clientX - rect.left) / rect.width;
      pct = Math.max(0, Math.min(1, pct));
      const dur = ytPlayer.getDuration();
      const time = pct * dur;

      dom.progressFill.style.width = (pct * 100) + '%';
      dom.progressThumb.style.left = (pct * 100) + '%';
      dom.timeCurrent.textContent = formatTime(time);

      return time;
    }

    function startDrag(e) {
      e.preventDefault();
      dragging = true;
      isSeeking = true;
      dom.progressBar.classList.add('dragging');
      seekToPosition(e);
    }

    function moveDrag(e) {
      if (!dragging) return;
      seekToPosition(e);
    }

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      dom.progressBar.classList.remove('dragging');
      const time = seekToPosition(e.changedTouches ? e.changedTouches[0] : e);
      isSeeking = false;

      if (isHost) {
        ytPlayer.seekTo(time, true);
        setTimeout(() => broadcastState(), 200);
      } else {
        peerMgr.sendToHost({ type: 'request-seek', time });
      }
    }

    dom.progressBar.addEventListener('mousedown', startDrag);
    dom.progressBar.addEventListener('touchstart', startDrag, { passive: false });
    document.addEventListener('mousemove', moveDrag);
    document.addEventListener('touchmove', moveDrag, { passive: true });
    document.addEventListener('mouseup', endDrag);
    document.addEventListener('touchend', endDrag);
  }

  /* ================================================
     EVENT WIRING
     ================================================ */

  function wireHomeEvents() {
    // Room code input formatting
    dom.roomCodeInput.addEventListener('input', () => {
      let v = dom.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (v.length > 6) v = v.slice(0, 6);
      // Add space after 3rd char for display
      if (v.length > 3) {
        dom.roomCodeInput.value = v.slice(0, 3) + ' ' + v.slice(3);
      } else {
        dom.roomCodeInput.value = v;
      }
    });

    // CREATE ROOM
    dom.btnCreate.addEventListener('click', async () => {
      const name = dom.hostName.value.trim() || 'Host';
      showLoading('Creating room...');
      try {
        peerMgr = new PeerManager();
        const code = await peerMgr.createRoom(name);
        isHost = true;

        await initPlayer();
        setupRoomEvents();
        startSyncBroadcast();
        startProgressUpdates();

        dom.roomCodeText.textContent = formatCode(code);
        renderDeviceList([{ name, role: 'Host' }]);
        updateSyncIndicator('good', 'Host');
        showScreen('room');
        toast('Room created! Share the code.', 'success');

        // Auto-open share modal
        setTimeout(() => openShareModal(), 500);
      } catch (err) {
        toast(err.message || 'Failed to create room', 'error');
      } finally {
        hideLoading();
      }
    });

    // JOIN ROOM
    dom.btnJoin.addEventListener('click', async () => {
      const name = dom.guestName.value.trim() || 'Guest';
      const code = dom.roomCodeInput.value.replace(/\s/g, '').toUpperCase();

      if (code.length !== 6) {
        toast('Enter a 6-character room code', 'warning');
        return;
      }

      showLoading('Joining room...');
      try {
        peerMgr = new PeerManager();
        await peerMgr.joinRoom(code, name);
        isHost = false;

        await initPlayer();
        setupRoomEvents();
        startProgressUpdates();

        dom.roomCodeText.textContent = formatCode(code);
        updateSyncIndicator('warning', 'Syncing...');
        showScreen('room');
        toast('Connected! Syncing...', 'success');

        // Start sync
        await startClientSync();
      } catch (err) {
        toast(err.message || 'Failed to join room', 'error');
        if (peerMgr) peerMgr.destroy();
      } finally {
        hideLoading();
      }
    });
  }

  function setupRoomEvents() {
    // ---- Peer events (these are on the NEW peerMgr instance, so always fresh) ----
    if (isHost) {
      peerMgr.on('peer-joined', ({ name }) => {
        toast(`${name} joined`, 'info');
        addChatMessage(null, `${name} joined the room`, false, true);
        renderDeviceList(peerMgr._getDeviceList());
        // Send current queue & state to new client
        broadcastQueue();
        setTimeout(() => broadcastState(), 500);
      });

      peerMgr.on('peer-left', ({ name }) => {
        toast(`${name} left`, 'warning');
        addChatMessage(null, `${name} left the room`, false, true);
        renderDeviceList(peerMgr._getDeviceList());
      });

      peerMgr.on('message', ({ peerId, data }) => {
        handleHostIncoming(peerId, data);
      });

      peerMgr.on('chat', ({ sender, text }) => {
        addChatMessage(sender, text, false);
      });
    } else {
      peerMgr.on('message', ({ data }) => {
        handleClientIncoming(data);
      });

      peerMgr.on('chat', (msg) => {
        // Don't show own messages again
        if (msg.peerId === peerMgr.peer?.id) return;
        addChatMessage(msg.sender, msg.text, false);
      });

      peerMgr.on('device-list', (devices) => {
        renderDeviceList(devices);
      });

      peerMgr.on('disconnected', () => {
        toast('Disconnected from host', 'error');
        updateSyncIndicator('error', 'Disconnected');
        if (syncEngine) syncEngine.stopCorrectionLoop();
      });
    }

    // ---- UI event listeners (wire ONCE, they use globals so always correct) ----
    if (!roomEventsWired) {
      roomEventsWired = true;

      dom.btnPlay.addEventListener('click', () => {
        unlockAudio();
        hidePlayUnlockOverlay();
        if (isHost) {
          if (queue.length === 0) {
            toast('Please add a YouTube URL first', 'warning');
            return;
          }
          if (ytPlayer.isPlaying()) {
            ytPlayer.pause();
          } else {
            ytPlayer.play();
          }
          setTimeout(() => broadcastState(), 100);
        } else {
          peerMgr.sendToHost({ type: 'request-toggle' });
        }
      });

      dom.btnNext.addEventListener('click', () => {
        if (isHost) playNext();
        else peerMgr.sendToHost({ type: 'request-next' });
      });

      dom.btnPrev.addEventListener('click', () => {
        if (isHost) playPrev();
        else peerMgr.sendToHost({ type: 'request-prev' });
      });

      // ---- Volume (local only) ----
      dom.volumeSlider.addEventListener('input', () => {
        const vol = parseInt(dom.volumeSlider.value);
        ytPlayer.setVolume(vol);
        updateVolumeIcon(vol);
      });

      dom.btnVolume.addEventListener('click', () => {
        if (ytPlayer.isMuted()) {
          ytPlayer.unMute();
          updateVolumeIcon(parseInt(dom.volumeSlider.value));
        } else {
          ytPlayer.mute();
          dom.volumeIcon.textContent = 'volume_off';
        }
      });

      // ---- URL Add ----
      dom.btnAdd.addEventListener('click', () => {
        const url = dom.urlInput.value.trim();
        if (url) addToQueue(url);
      });
      dom.urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const url = dom.urlInput.value.trim();
          if (url) addToQueue(url);
        }
      });

      // Handle paste
      dom.urlInput.addEventListener('paste', () => {
        setTimeout(() => {
          const url = dom.urlInput.value.trim();
          if (url && YouTubePlayer.extractVideoId(url)) {
            addToQueue(url);
          }
        }, 100);
      });

      // ---- Tabs ----
      dom.tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const tab = btn.dataset.tab;
          activeTab = tab;
          dom.tabBtns.forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          [dom.tabQueue, dom.tabDevices, dom.tabChat].forEach((t) => t.classList.remove('active'));
          $(`#tab-${tab}`).classList.add('active');

          if (tab === 'chat') {
            chatUnread = 0;
            dom.chatBadge.classList.add('hidden');
          }
        });
      });

      // ---- Chat ----
      dom.btnSend.addEventListener('click', sendChat);
      dom.chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') sendChat();
      });

      // ---- Manual Sync ----
      dom.btnManualSync.addEventListener('click', async () => {
        if (isHost || !syncEngine) return;
        
        // Animate button
        dom.btnManualSync.style.transform = 'rotate(180deg)';
        dom.btnManualSync.style.transition = 'transform 0.3s ease';
        setTimeout(() => {
          dom.btnManualSync.style.transform = 'none';
          dom.btnManualSync.style.transition = 'none';
        }, 300);

        toast('Syncing...', 'info', 1000);
        
        // Quick clock resync
        try {
          const pingSender = peerMgr.createPingSender();
          await syncEngine.performClockSync(pingSender, 3);
        } catch (e) {}

        const expected = syncEngine.getExpectedHostTime();
        if (expected !== null) {
          ytPlayer.seekTo(expected, true);
          toast('Synced to Host!', 'success');
        }
      });

      // ---- Leave ----
      dom.btnLeave.addEventListener('click', leaveRoom);

      // ---- Share ----
      dom.btnShare.addEventListener('click', openShareModal);
      dom.btnCloseModal.addEventListener('click', closeShareModal);
      dom.shareModal.querySelector('.modal-backdrop').addEventListener('click', closeShareModal);
      dom.btnCopyCode.addEventListener('click', () => {
        const code = peerMgr.roomCode;
        navigator.clipboard?.writeText(code).then(() => {
          toast('Code copied!', 'success');
        }).catch(() => {
          // Fallback
          toast(`Code: ${formatCode(code)}`, 'info', 5000);
        });
      });

      // ---- Progress bar ----
      setupProgressBar();
    }
  }

  /* ------ Host: handle incoming client requests ------ */
  function handleHostIncoming(peerId, data) {
    switch (data.type) {
      case 'add-to-queue':
        queue.push({ videoId: data.videoId, title: data.title });
        renderQueue();
        broadcastQueue();
        if (queue.length === 1) playTrack(0);
        break;

      case 'remove-from-queue':
        removeFromQueue(data.index);
        break;

      case 'request-play':
        playTrack(data.index);
        break;

      case 'request-toggle':
        if (queue.length === 0) return;
        if (ytPlayer.isPlaying()) ytPlayer.pause();
        else ytPlayer.play();
        setTimeout(() => broadcastState(), 100);
        break;

      case 'request-next':
        playNext();
        break;

      case 'request-prev':
        playPrev();
        break;

      case 'request-seek':
        ytPlayer.seekTo(data.time, true);
        setTimeout(() => broadcastState(), 200);
        break;
    }
  }

  /* ------ Client: handle incoming host messages ------ */
  function handleClientIncoming(data) {
    switch (data.type) {
      case 'sync-state':
        handleSyncState(data);
        updatePlayButton();
        break;

      case 'queue-update':
        queue = data.queue || [];
        currentIndex = data.currentIndex;
        renderQueue();
        // Load correct video if needed
        if (currentIndex >= 0 && queue[currentIndex]) {
          const track = queue[currentIndex];
          dom.trackTitle.textContent = track.title;
          dom.playerOverlay.classList.remove('active');
          // Only load if a DIFFERENT video than what's currently loaded
          if (track.videoId !== currentLoadedVideoId) {
            currentLoadedVideoId = track.videoId;
            ytPlayer.loadVideo(track.videoId); // loadVideo, NOT cueVideo
          }
        }
        break;
    }
  }

  /* ------ Chat ------ */
  function sendChat() {
    const text = dom.chatInput.value.trim();
    if (!text) return;

    const sender = peerMgr.deviceName;

    if (isHost) {
      peerMgr.broadcast({ type: 'chat', sender, text, peerId: peerMgr.peer.id });
    } else {
      peerMgr.sendToHost({ type: 'chat', sender, text });
    }

    addChatMessage(sender, text, true);
    dom.chatInput.value = '';
  }

  /* ------ Share Modal ------ */
  function openShareModal() {
    const code = peerMgr.roomCode;
    dom.shareRoomCode.textContent = formatCode(code);
    drawQR(dom.qrCanvas, code);
    dom.shareModal.classList.remove('hidden');
  }

  function closeShareModal() {
    dom.shareModal.classList.add('hidden');
  }

  /* ------ Volume icon ------ */
  function updateVolumeIcon(vol) {
    if (vol === 0) dom.volumeIcon.textContent = 'volume_mute';
    else if (vol < 50) dom.volumeIcon.textContent = 'volume_down';
    else dom.volumeIcon.textContent = 'volume_up';
  }

  /* ------ Leave Room ------ */
  function leaveRoom() {
    if (syncEngine) {
      syncEngine.destroy();
      syncEngine = null;
    }
    if (syncBroadcastTimer) {
      clearInterval(syncBroadcastTimer);
      syncBroadcastTimer = null;
    }
    if (resyncIntervalId) {
      clearInterval(resyncIntervalId);
      resyncIntervalId = null;
    }
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
    if (peerMgr) {
      peerMgr.destroy();
      peerMgr = null;
    }

    queue = [];
    currentIndex = -1;
    isHost = false;
    deviceList = [];
    chatUnread = 0;
    activeTab = 'queue';
    currentLoadedVideoId = null;

    // Reset UI
    dom.chatMessages.innerHTML = '';
    dom.chatMessages.appendChild(dom.chatEmpty);
    dom.chatEmpty.style.display = '';
    dom.queueList.innerHTML = '';
    dom.queueList.appendChild(dom.queueEmpty);
    dom.queueEmpty.style.display = '';
    dom.trackTitle.textContent = 'No track playing';
    dom.playerOverlay.classList.add('active');
    dom.visualizer.classList.add('hidden');
    dom.playIcon.textContent = 'play_arrow';
    dom.progressFill.style.width = '0%';
    dom.progressThumb.style.left = '0%';
    dom.timeCurrent.textContent = '0:00';
    dom.timeTotal.textContent = '0:00';
    dom.btnManualSync.classList.add('hidden');

    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
    if (silentAudioEl) {
      silentAudioEl.pause();
      silentAudioEl = null;
    }

    showScreen('home');
    toast('Left the room', 'info');
  }

  /* ------ iOS audio unlock & Background Play ------ */
  function unlockAudio() {
    if (userInteracted) return;
    userInteracted = true;
    
    // 1. Unlock Web Audio API
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      ctx.resume();
    } catch { /* ignore */ }

    // 2. Request Wake Lock to keep screen/CPU alive
    requestWakeLock();

    // 3. Start silent audio loop to keep background execution alive on iOS
    startSilentAudioLoop();
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          console.log('Wake Lock released');
        });
      }
    } catch (err) {
      console.warn('Wake Lock error:', err);
    }
  }

  function startSilentAudioLoop() {
    if (silentAudioEl) return;
    
    // Create a tiny silent base64 audio file
    const silentWav = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
    silentAudioEl = new Audio(silentWav);
    silentAudioEl.loop = true;
    silentAudioEl.volume = 0.01; // Almost zero
    
    // Play it to keep the browser process alive in the background
    silentAudioEl.play().catch(() => {});
  }

  // Re-request wake lock when tab becomes visible again
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && userInteracted) {
      requestWakeLock();
    }
  });

  // Unlock on first interaction
  document.addEventListener('touchstart', unlockAudio, { once: true });
  document.addEventListener('click', unlockAudio, { once: true });

  /* ================================================
     SERVICE WORKER
     ================================================ */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  /* ================================================
     BOOT
     ================================================ */
  wireHomeEvents();
  showScreen('home');

  // Prefill device name suggestions
  const ua = navigator.userAgent;
  if (/iPad/.test(ua)) {
    dom.hostName.placeholder = 'e.g. iPad';
    dom.guestName.placeholder = 'e.g. iPad';
  } else if (/iPhone/.test(ua)) {
    dom.hostName.placeholder = 'e.g. iPhone';
    dom.guestName.placeholder = 'e.g. iPhone';
  }

})();
