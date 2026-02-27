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
    const newQuality = absDrift < 0.15 ? 'good' : absDrift < 0.5 ? 'ok' : 'bad';
    if (newQuality !== this.syncQuality) {
      this.syncQuality = newQuality;
      if (this.onQualityChange) this.onQualityChange(newQuality);
    }

    // Hard seek for large drift (>1s)
    if (absDrift > 1.0) {
      return { type: 'seek', time: targetTime, drift };
    }
    // Micro-seek for moderate drift (>0.15s)
    // YouTube API doesn't support arbitrary playback rates,
    // so we nudge with a small seek instead
    if (absDrift > 0.15) {
      return { type: 'seek', time: targetTime, drift };
    }

    return { type: 'none', drift };
  }

  /**
   * Start a periodic correction loop.
   * getCurrent() → player current time
   * apply(correction) → apply the correction to the player
   */
  startCorrectionLoop(getCurrent, apply, intervalMs = 500) {
    this.stopCorrectionLoop();
    this.correctionInterval = setInterval(() => {
      const correction = this.computeCorrection(getCurrent());
      if (correction.type !== 'none') {
        apply(correction);
      } else {
        // Reset rate to 1 if we're in sync
        apply({ type: 'rate', rate: 1.0, drift: 0 });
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
