import type { AppSettings } from "../types/protocol";

export type CueName =
  | "join"
  | "leave"
  | "mute"
  | "unmute"
  | "deafen"
  | "undeafen"
  | "ptt_on"
  | "ptt_off"
  | "stream_on"
  | "stream_off"
  | "viewer_join"
  | "viewer_leave"
  | "message"
  | "mention";

type CueGroup = "self" | "message" | "mention" | "peerPresence" | "stream" | "viewer";

/** Which notification group each cue belongs to; own actions are never optional. */
const CUE_GROUP: Record<CueName, CueGroup> = {
  join: "peerPresence",
  leave: "peerPresence",
  mute: "self",
  unmute: "self",
  deafen: "self",
  undeafen: "self",
  ptt_on: "self",
  ptt_off: "self",
  stream_on: "stream",
  stream_off: "stream",
  viewer_join: "viewer",
  viewer_leave: "viewer",
  message: "message",
  mention: "mention",
};

const PASSIVE_NOTIFICATION_CUES = new Set<CueName>([
  "message",
  "mention",
  "join",
  "leave",
  "stream_on",
  "stream_off",
  "viewer_join",
  "viewer_leave",
]);

/**
 * Kordon signature acoustic chimes: layered warm fundamental + soft 2nd harmonic
 * sculpted through a gentle low-pass envelope for distinct, recognizable UI cues.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private volume = 0.5;
  private dnd = false;
  private groups: Record<CueGroup, boolean> = {
    self: true,
    message: true,
    mention: true,
    peerPresence: true,
    stream: true,
    viewer: true,
  };

  setConfig(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = Math.max(0, Math.min(1, volume));
  }

  /** Applies the persisted notification switches without touching call sites. */
  applySettings(settings: AppSettings): void {
    this.setConfig(settings.soundEffects, settings.soundVolume);
    this.groups = {
      self: true,
      message: !settings.muteNormalMessageSounds,
      mention: settings.mentionSound !== false,
      peerPresence: settings.peerPresenceSound !== false,
      stream: settings.streamSound !== false,
      viewer: settings.viewerSound === true,
    };
  }

  setDnd(dnd: boolean): void {
    this.dnd = dnd;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled || this.volume <= 0) return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private warmTone(
    freq: number,
    durationMs: number,
    delayMs = 0,
    gainScale = 1,
    filterCutoff = 1800
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + delayMs / 1000;
    const end = start + durationMs / 1000;

    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, start);

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 2, start);

    const h2Gain = ctx.createGain();
    h2Gain.gain.setValueAtTime(0.22, start);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(filterCutoff, start);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(260, filterCutoff * 0.45),
      end
    );

    const masterGain = ctx.createGain();
    const peak = 0.24 * this.volume * gainScale;
    masterGain.gain.setValueAtTime(0.0001, start);
    masterGain.gain.linearRampToValueAtTime(peak, start + 0.006);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc1.connect(filter);
    osc2.connect(h2Gain);
    h2Gain.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    osc1.start(start);
    osc2.start(start);
    osc1.stop(end + 0.02);
    osc2.stop(end + 0.02);
  }

  /**
   * `force` bypasses the notification switches and DND. Used for the user's own
   * voice-channel join/leave confirmation, which is feedback rather than a
   * notification about someone else.
   */
  play(cue: CueName, opts?: { force?: boolean }): void {
    if (!opts?.force) {
      if (this.dnd && PASSIVE_NOTIFICATION_CUES.has(cue)) return;
      if (!this.groups[CUE_GROUP[cue]]) return;
    }
    switch (cue) {
      case "join":
        this.warmTone(523.25, 130, 0, 0.9, 2100);
        this.warmTone(783.99, 175, 95, 1.0, 2400);
        break;
      case "leave":
        this.warmTone(329.63, 135, 0, 0.9, 1500);
        this.warmTone(246.94, 185, 95, 0.95, 1100);
        break;
      case "mute":
        this.warmTone(329.63, 90, 0, 0.85, 1400);
        this.warmTone(261.63, 115, 60, 0.9, 900);
        break;
      case "unmute":
        this.warmTone(261.63, 90, 0, 0.85, 1000);
        this.warmTone(329.63, 115, 60, 0.95, 2200);
        break;
      case "deafen":
        this.warmTone(293.66, 95, 0, 0.85, 1300);
        this.warmTone(220.0, 95, 65, 0.85, 950);
        this.warmTone(174.61, 130, 130, 0.95, 700);
        break;
      case "undeafen":
        this.warmTone(174.61, 95, 0, 0.8, 1100);
        this.warmTone(220.0, 95, 65, 0.85, 1600);
        this.warmTone(293.66, 130, 130, 0.95, 2300);
        break;
      case "stream_on":
        this.warmTone(523.25, 130, 0, 0.85, 1900);
        this.warmTone(659.25, 130, 95, 0.9, 2200);
        this.warmTone(783.99, 140, 190, 0.95, 2500);
        this.warmTone(1046.5, 220, 285, 1.0, 2800);
        break;
      case "stream_off":
        this.warmTone(783.99, 130, 0, 0.85, 2100);
        this.warmTone(659.25, 130, 95, 0.85, 1600);
        this.warmTone(523.25, 210, 190, 0.9, 1100);
        break;
      case "viewer_join":
        this.warmTone(587.33, 150, 0, 0.78, 2200);
        this.warmTone(880.0, 220, 130, 0.85, 2600);
        break;
      case "viewer_leave":
        this.warmTone(440.0, 150, 0, 0.75, 1700);
        this.warmTone(293.66, 220, 130, 0.8, 1200);
        break;
      case "message":
        this.warmTone(523.25, 65, 0, 0.42, 1350);
        this.warmTone(659.25, 85, 55, 0.38, 1500);
        break;
      case "mention":
        this.warmTone(783.99, 115, 0, 0.85, 2700);
        this.warmTone(1046.5, 190, 95, 0.95, 3000);
        break;
      case "ptt_on":
        this.warmTone(659.25, 65, 0, 0.55, 2000);
        break;
      case "ptt_off":
        this.warmTone(440.0, 65, 0, 0.48, 1200);
        break;
    }
  }
}

export const soundEngine = new SoundEngine();
