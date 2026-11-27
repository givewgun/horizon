/**
 * Pure Web Audio API Mission Control Soundscape (zero external audio files).
 *
 * Muted by default. When toggled on by the user:
 *   - Plays an ultra-subtle, warm deep-space harmonic ambient drone
 *   - Synthesizes crisp aerospace telemetry tones (sonar ping, seismic chime,
 *     countdown tick, target lock chirp) on user interactions & Autopilot hops.
 */

class SoundscapeEngine {
  private ctx: AudioContext | null = null;
  private enabled = false;
  private droneGain: GainNode | null = null;
  private droneOscs: OscillatorNode[] = [];

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) {
      this.startDrone();
      this.playLockChirp();
    } else {
      this.stopDrone();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private startDrone(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.droneGain) return;
    try {
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.gain.exponentialRampToValueAtTime(0.022, ctx.currentTime + 1.4);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(220, ctx.currentTime);

      filter.connect(master);
      master.connect(ctx.destination);

      // Gentle 55 Hz (A1) + 82.4 Hz (E2) + 110.3 Hz detuned cosmic fifth drone
      const freqs = [55, 82.41, 110.3];
      const oscs: OscillatorNode[] = [];
      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = f === 55 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(f, ctx.currentTime);
        const g = ctx.createGain();
        g.gain.setValueAtTime(f === 55 ? 0.5 : 0.22, ctx.currentTime);
        osc.connect(g);
        g.connect(filter);
        osc.start();
        oscs.push(osc);
      }

      this.droneGain = master;
      this.droneOscs = oscs;
    } catch {
      /* browser audio policy block — safely ignore */
    }
  }

  private stopDrone(): void {
    const ctx = this.ctx;
    const gain = this.droneGain;
    const oscs = this.droneOscs;
    this.droneGain = null;
    this.droneOscs = [];
    if (!ctx || !gain) return;
    try {
      const now = ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      window.setTimeout(() => {
        for (const o of oscs) {
          try {
            o.stop();
            o.disconnect();
          } catch {
            /* ignore */
          }
        }
        gain.disconnect();
      }, 420);
    } catch {
      /* ignore */
    }
  }

  /** Crisp high-tech target lock / confirmation chirp */
  playLockChirp(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1320, now + 0.08);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.045, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  /** Soft aerospace radar ping (overhead flight / autopilot waypoint) */
  playRadarPing(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.04, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  /** Resonant low-frequency chime scaled by earthquake magnitude */
  playSeismicChime(magnitude = 5): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const baseFreq = Math.max(90, 260 - magnitude * 22);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, now + 0.75);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.82);
  }

  /** Launch countdown terminal count beep (high pitch at T-0) */
  playCountdownTick(isLiftoff = false): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isLiftoff ? 1568 : 784, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isLiftoff ? 0.06 : 0.035, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (isLiftoff ? 0.45 : 0.12));
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (isLiftoff ? 0.48 : 0.14));
  }
}

export const soundscape = new SoundscapeEngine();
