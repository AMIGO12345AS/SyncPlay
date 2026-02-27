/* ================================================
   YouTubePlayer — IFrame API Wrapper
   ================================================ */
class YouTubePlayer {
  constructor(containerId) {
    this.containerId = containerId;
    this.player = null;
    this.ready = false;
    this._readyPromise = null;
    this._onStateChange = null;
    this._onError = null;
  }

  /* ------ Initialise ------ */
  init() {
    if (this._readyPromise) return this._readyPromise;

    this._readyPromise = new Promise((resolve) => {
      const create = () => {
        this.player = new YT.Player(this.containerId, {
          height: '100%',
          width: '100%',
          playerVars: {
            autoplay: 0,
            controls: 0,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,   // crucial for iOS
            enablejsapi: 1,
            origin: location.origin,
            fs: 0,
            iv_load_policy: 3, // no annotations
          },
          events: {
            onReady: () => {
              this.ready = true;
              resolve();
            },
            onStateChange: (e) => {
              if (this._onStateChange) this._onStateChange(e.data);
            },
            onError: (e) => {
              if (this._onError) this._onError(e.data);
            },
          },
        });
      };

      if (window.YT && window.YT.Player) {
        create();
      } else {
        // Load the IFrame API
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
        window.onYouTubeIframeAPIReady = create;
      }
    });

    return this._readyPromise;
  }

  /* ------ Listeners ------ */
  onStateChange(fn) { this._onStateChange = fn; }
  onError(fn) { this._onError = fn; }

  /* ------ Controls ------ */
  loadVideo(videoId, startSeconds = 0) {
    if (!this.ready) return;
    this.player.loadVideoById({ videoId, startSeconds });
  }

  cueVideo(videoId, startSeconds = 0) {
    if (!this.ready) return;
    this.player.cueVideoById({ videoId, startSeconds });
  }

  play() {
    if (!this.ready) return;
    this.player.playVideo();
  }

  pause() {
    if (!this.ready) return;
    this.player.pauseVideo();
  }

  seekTo(seconds, allowSeekAhead = true) {
    if (!this.ready) return;
    this.player.seekTo(seconds, allowSeekAhead);
  }

  setVolume(vol) {
    if (!this.ready) return;
    this.player.setVolume(vol); // 0-100
  }

  getVolume() {
    return this.ready ? this.player.getVolume() : 100;
  }

  mute() { if (this.ready) this.player.mute(); }
  unMute() { if (this.ready) this.player.unMute(); }
  isMuted() { return this.ready ? this.player.isMuted() : false; }

  setPlaybackRate(rate) {
    if (!this.ready) return;
    this.player.setPlaybackRate(rate);
  }

  /* ------ Getters ------ */
  getCurrentTime() {
    return this.ready ? this.player.getCurrentTime() : 0;
  }

  getDuration() {
    return this.ready ? this.player.getDuration() : 0;
  }

  getState() {
    if (!this.ready) return -1;
    return this.player.getPlayerState();
  }

  getVideoLoadedFraction() {
    return this.ready ? this.player.getVideoLoadedFraction() : 0;
  }

  /* ------ State constants ------ */
  static get UNSTARTED() { return -1; }
  static get ENDED()     { return 0; }
  static get PLAYING()   { return 1; }
  static get PAUSED()    { return 2; }
  static get BUFFERING() { return 3; }
  static get CUED()      { return 5; }

  /* ------ Helpers ------ */
  isPlaying() {
    return this.getState() === YouTubePlayer.PLAYING;
  }

  isPaused() {
    const s = this.getState();
    return s === YouTubePlayer.PAUSED || s === YouTubePlayer.CUED || s === YouTubePlayer.UNSTARTED;
  }

  /**
   * Extract video ID from various YouTube URL formats.
   * Returns null if not recognised.
   */
  static extractVideoId(input) {
    if (!input) return null;
    input = input.trim();

    // Already a bare video id (11 chars, alphanumeric + _-)
    if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;

    try {
      const url = new URL(input);
      // youtu.be/ID
      if (url.hostname === 'youtu.be') return url.pathname.slice(1).split('/')[0] || null;
      // youtube.com/watch?v=ID
      if (url.searchParams.has('v')) return url.searchParams.get('v');
      // youtube.com/embed/ID  or youtube.com/v/ID or youtube.com/shorts/ID
      const match = url.pathname.match(/\/(embed|v|shorts)\/([A-Za-z0-9_-]{11})/);
      if (match) return match[2];
    } catch (_) {
      // not a URL — try regex
      const m = input.match(/[A-Za-z0-9_-]{11}/);
      return m ? m[0] : null;
    }

    return null;
  }

  /**
   * Fetch video title via noembed (free, no API key).
   */
  static async fetchTitle(videoId) {
    try {
      const res = await fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${videoId}`);
      const data = await res.json();
      return data.title || 'Unknown Title';
    } catch {
      return 'Unknown Title';
    }
  }
}
