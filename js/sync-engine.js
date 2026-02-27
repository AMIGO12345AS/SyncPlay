/* ================================================
   SyncEngine — NTP-style clock sync + playback sync
   ================================================ */
class SyncEngine {
  constructor() {
    this.clockOffset = 0;       // ms, local + offset ≈ host time
    this.roundTrip = Infinity;
    this.samples = [];
    this.lastHostState = null;  // { currentTime, timestamp, playing, videoId }
    this.correctionInterval = null;
    this.onCorrection = null;   // callback(correction)
    this.syncQuality = 'good';  // good | ok | bad
    this.onQualityChange = null;
  }

  /* ---------- Clock Synchronisation ---------- */

  /**
   * Perform NTP-like clock sync with the host.
   * sendPing(localTimestamp) → Promise<hostTimestamp>
   */
  async performClockSync(sendPing, rounds = 7) {
    this.samples = [];

    for (let i = 0; i < rounds; i++) {
      const t1 = Date.now();
      try {
        const hostTime = await sendPing(t1);
        const t4 = Date.now();
        const rtt = t4 - t1;
        const offset = hostTime - t1 - rtt / 2;
        this.samples.push({ offset, rtt });
      } catch {
        // skip failed ping
      }
      await this._sleep(80);
    }

    if (this.samples.length === 0) return 0;

    // Sort by RTT (lowest = most accurate)
    this.samples.sort((a, b) => a.rtt - b.rtt);

    // Take best 3 and average their offsets
    const best = this.samples.slice(0, Math.min(3, this.samples.length));
    this.clockOffset = best.reduce((s, x) => s + x.offset, 0) / best.length;
    this.roundTrip = best[0].rtt;

    return this.clockOffset;
  }

  /** Convert local timestamp to estimated host time */
  toHostTime(localTime) {
    return localTime + this.clockOffset;
  }

  /* ---------- Playback Synchronisation ---------- */

  /**
   * Update with latest host state broadcast.
   */
  updateHostState(state) {
    // state: { currentTime, timestamp (hostTime), playing, videoId }
    this.lastHostState = state;
  }

  getExpectedHostTime() {
    if (!this.lastHostState) return null;
    const state = this.lastHostState;
    if (!state.playing) return state.currentTime;
    const hostNow = this.toHostTime(Date.now());
    const elapsed = (hostNow - state.timestamp) / 1000;
    return state.currentTime + elapsed;
  }

  /**
   * Given the local player's current time, compute a correction.
   * Returns: { type: 'none' | 'seek' | 'rate', time?, rate? }
   */
  computeCorrection(playerCurrentTime) {
    if (!this.lastHostState) return { type: 'none', drift: 0 };

    const state = this.lastHostState;
    let targetTime;

    if (state.playing) {
      const hostNow = this.toHostTime(Date.now());
      const elapsed = (hostNow - state.timestamp) / 1000;
      targetTime = state.currentTime + elapsed;
    } else {
      targetTime = state.currentTime;
    }

    const drift = targetTime - playerCurrentTime;

    // Update quality
    const absDrift = Math.abs(drift);
    const newQuality = absDrift < 0.25 ? 'good' : absDrift < 0.6 ? 'ok' : 'bad';
    if (newQuality !== this.syncQuality) {
      this.syncQuality = newQuality;
      if (this.onQualityChange) this.onQualityChange(newQuality);
    }

    const now = Date.now();
    if (!this.lastCorrectionTime) this.lastCorrectionTime = 0;

    // Only correct if drift is noticeable (>0.25s) AND we haven't corrected in the last 3 seconds
    // This prevents the "stuck play" stuttering loop completely
    if (absDrift > 0.25 && (now - this.lastCorrectionTime > 3000)) {
      this.lastCorrectionTime = now;
      // Add 0.1s forward compensation for the time it takes to execute the seek
      return { type: 'seek', time: targetTime + 0.1, drift };
    }

    return { type: 'none', drift };
  }

  /**
   * Start a periodic correction loop.
   * getCurrent() → player current time
   * apply(correction) → apply the correction to the player
   */
  startCorrectionLoop(getCurrent, apply, intervalMs = 1000) {
    this.stopCorrectionLoop();
    this.correctionInterval = setInterval(() => {
      const correction = this.computeCorrection(getCurrent());
      if (correction.type !== 'none') {
        apply(correction);
      }
      if (this.onCorrection) this.onCorrection(correction);
    }, intervalMs);
  }

  stopCorrectionLoop() {
    if (this.correctionInterval) {
      clearInterval(this.correctionInterval);
      this.correctionInterval = null;
    }
  }

  /* ---------- Utility ---------- */

  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  destroy() {
    this.stopCorrectionLoop();
  }
}
