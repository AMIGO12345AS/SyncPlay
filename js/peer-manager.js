/* ================================================
   PeerManager — WebRTC room management via PeerJS
   ================================================ */
class PeerManager {
  constructor() {
    this.peer = null;
    this.isHost = false;
    this.roomCode = '';
    this.deviceName = 'Device';

    // Host: map of peerId → { conn, name, ping }
    this.clients = new Map();
    // Client: connection to host
    this.hostConn = null;

    // Callbacks
    this._handlers = {};
  }

  /* ------ Events ------ */
  on(event, fn) {
    if (!this._handlers[event]) this._handlers[event] = [];
    this._handlers[event].push(fn);
  }

  _emit(event, ...args) {
    (this._handlers[event] || []).forEach((fn) => fn(...args));
  }

  /* ------ Room Code ------ */
  _generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  _formatCode(code) {
    return code.slice(0, 3) + ' ' + code.slice(3);
  }

  /* ------ Create Room (Host) ------ */
  createRoom(deviceName) {
    return new Promise((resolve, reject) => {
      this.isHost = true;
      this.deviceName = deviceName || 'Host';
      this.roomCode = this._generateCode();
      const peerId = 'syncplay-' + this.roomCode;

      this.peer = new Peer(peerId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });

      const timeout = setTimeout(() => {
        reject(new Error('Connection timed out. Please try again.'));
        this.destroy();
      }, 15000);

      this.peer.on('open', () => {
        clearTimeout(timeout);
        this._setupHostListeners();
        resolve(this.roomCode);
      });

      this.peer.on('error', (err) => {
        clearTimeout(timeout);
        if (err.type === 'unavailable-id') {
          // Room code collision — retry
          this.peer.destroy();
          this.roomCode = this._generateCode();
          // Recursively try again
          this.createRoom(deviceName).then(resolve).catch(reject);
        } else {
          reject(err);
        }
      });
    });
  }

  _setupHostListeners() {
    this.peer.on('connection', (conn) => {
      conn.on('open', () => {
        // Ask for identity
        conn.send({ type: 'request-identity' });
      });

      conn.on('data', (data) => {
        this._handleHostMessage(conn, data);
      });

      conn.on('close', () => {
        const client = this.clients.get(conn.peer);
        const name = client ? client.name : 'Someone';
        this.clients.delete(conn.peer);
        this._emit('peer-left', { peerId: conn.peer, name });
        // Notify remaining clients
        this.broadcast({ type: 'device-list', devices: this._getDeviceList() });
      });

      conn.on('error', () => {
        this.clients.delete(conn.peer);
      });
    });

    this.peer.on('disconnected', () => {
      // Try to reconnect
      if (!this.peer.destroyed) {
        setTimeout(() => this.peer.reconnect(), 2000);
      }
    });
  }

  _handleHostMessage(conn, data) {
    if (!data || !data.type) return;

    switch (data.type) {
      case 'identity':
        this.clients.set(conn.peer, {
          conn,
          name: data.name || 'Guest',
          ping: 0,
        });
        // Send welcome with current state
        conn.send({
          type: 'welcome',
          roomCode: this.roomCode,
          hostName: this.deviceName,
        });
        this._emit('peer-joined', { peerId: conn.peer, name: data.name });
        // Broadcast updated device list
        this.broadcast({ type: 'device-list', devices: this._getDeviceList() });
        break;

      case 'ping':
        // Respond to clock sync ping
        conn.send({ type: 'pong', clientTime: data.clientTime, hostTime: Date.now() });
        break;

      case 'chat':
        // Re-broadcast chat to all clients
        this.broadcast({ type: 'chat', sender: data.sender, text: data.text, peerId: conn.peer });
        this._emit('chat', { sender: data.sender, text: data.text, peerId: conn.peer });
        break;

      default:
        // Forward to app handler
        this._emit('message', { peerId: conn.peer, data });
        break;
    }
  }

  /* ------ Join Room (Client) ------ */
  joinRoom(code, deviceName) {
    return new Promise((resolve, reject) => {
      this.isHost = false;
      this.deviceName = deviceName || 'Guest';
      this.roomCode = code.toUpperCase().replace(/\s/g, '');

      if (this.roomCode.length !== 6) {
        reject(new Error('Invalid room code. Must be 6 characters.'));
        return;
      }

      const hostPeerId = 'syncplay-' + this.roomCode;

      this.peer = new Peer(undefined, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });

      const timeout = setTimeout(() => {
        reject(new Error('Could not connect to room. Check the code and try again.'));
        this.destroy();
      }, 15000);

      this.peer.on('open', () => {
        const conn = this.peer.connect(hostPeerId, { reliable: true });

        conn.on('open', () => {
          clearTimeout(timeout);
          this.hostConn = conn;
          // Send identity
          conn.send({ type: 'identity', name: this.deviceName });
          this._setupClientListeners(conn);
          resolve();
        });

        conn.on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      this.peer.on('error', (err) => {
        clearTimeout(timeout);
        if (err.type === 'peer-unavailable') {
          reject(new Error('Room not found. Check the code and try again.'));
        } else {
          reject(err);
        }
      });
    });
  }

  _setupClientListeners(conn) {
    conn.on('data', (data) => {
      if (!data || !data.type) return;

      switch (data.type) {
        case 'request-identity':
          conn.send({ type: 'identity', name: this.deviceName });
          break;
        case 'welcome':
          this._emit('welcome', data);
          break;
        case 'pong':
          this._emit('pong', data);
          break;
        case 'device-list':
          this._emit('device-list', data.devices);
          break;
        case 'chat':
          this._emit('chat', data);
          break;
        default:
          this._emit('message', { data });
          break;
      }
    });

    conn.on('close', () => {
      this._emit('disconnected');
    });

    conn.on('error', () => {
      this._emit('disconnected');
    });

    this.peer.on('disconnected', () => {
      if (!this.peer.destroyed) {
        setTimeout(() => this.peer.reconnect(), 2000);
      }
    });
  }

  /* ------ Messaging ------ */

  /** Host: send to all clients */
  broadcast(data) {
    if (!this.isHost) return;
    for (const [, client] of this.clients) {
      if (client.conn && client.conn.open) {
        client.conn.send(data);
      }
    }
  }

  /** Host: send to one client */
  sendTo(peerId, data) {
    const client = this.clients.get(peerId);
    if (client && client.conn && client.conn.open) {
      client.conn.send(data);
    }
  }

  /** Client: send to host */
  sendToHost(data) {
    if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(data);
    }
  }

  /* ------ Device list ------ */
  _getDeviceList() {
    const devices = [
      { name: this.deviceName, role: 'Host', peerId: this.peer.id },
    ];
    for (const [peerId, client] of this.clients) {
      devices.push({ name: client.name, role: 'Guest', peerId, ping: client.ping });
    }
    return devices;
  }

  getDeviceCount() {
    return this.isHost ? 1 + this.clients.size : 0; // Client doesn't track count directly
  }

  /* ------ Clock sync (client side) ------ */
  /**
   * Returns a function that can be used with SyncEngine.performClockSync().
   * Returns a Promise that resolves with the host's timestamp.
   */
  createPingSender() {
    return (clientTime) => {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Ping timeout')), 3000);

        const handler = (data) => {
          if (data.type === 'pong' && data.clientTime === clientTime) {
            clearTimeout(timeout);
            // Remove this specific handler
            const idx = this._handlers['pong']?.indexOf(handler);
            if (idx > -1) this._handlers['pong'].splice(idx, 1);
            resolve(data.hostTime);
          }
        };

        this.on('pong', handler);
        this.sendToHost({ type: 'ping', clientTime });
      });
    };
  }

  /* ------ Cleanup ------ */
  destroy() {
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    this.clients.clear();
    this.hostConn = null;
    this._handlers = {};
  }
}
