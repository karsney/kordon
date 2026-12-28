import { APP_CONFIG } from "../config/appConfig";
import type { AppSettings, IceServerConfig, PeerState, RtcSignalPayload, StreamConfig } from "../types/protocol";
import type { MediaTransport, RemoteStreamEntry } from "../types/mediaTransport";
import { H264PublishCoordinator } from "./h264DataChannel";
import { AudioDeviceRecovery, recoverVoiceAudioDevices } from "./audioDeviceRecovery";
import { LocalMicPipeline } from "./localMicPipeline";
import { attachCameraSender, collectRemoteCameraEntries, detachCameraSender, LocalCameraPipeline } from "./rtcCamera";
import { NativeCaptureBridge } from "./nativeCaptureBridge";
import { applyPeerAudioGain, applyPeerOutputDevice, isPeerAudioActive, primePeerAudioPlayback, resumePeerAudioNode } from "./peerAudioPlayback";
import { AdaptiveCongestionController } from "./rtcAdaptive";
import { applyVoiceSenderPriority, handleSessionSignal, type SignalResult } from "./rtcNegotiation";
import {
  attachScreenSenders, closePeerSession, createPeerSession, detachScreenSenders,
  detachScreenVideoSender, reattachInboundVideo, type PeerRecoveryKind, type PeerSession,
} from "./rtcPeerSession";
import { BoundedRecovery, ResetBudget } from "./rtcRecovery";
import { recoverPeer as runPeerRecovery } from "./rtcPeerRecovery";
import { RtcIceConfig } from "./rtcIceConfig";
import { StreamStatsTracker, type StreamStatsSnapshot } from "./rtcStats";
import { VoiceHealthWatchdog } from "./voiceHealthWatchdog";

export type { RemoteStreamEntry, StreamStatsSnapshot };

interface EngineCallbacks {
  sendSignal: (targetPeerId: string, payload: RtcSignalPayload) => void;
  onSpeakingChange: (speakingIds: Record<string, boolean>) => void;
  onVoicePingChange?: (rttMs: number | null) => void;
  onRemoteStreamsChange: (streams: RemoteStreamEntry[]) => void;
  onRemoteCameraStreamsChange?: (streams: RemoteStreamEntry[]) => void;
  onStreamStats?: (stats: StreamStatsSnapshot) => void;
  onStreamViewerCountChange: (count: number) => void;
  onLocalStreamStopped: () => void;
  onLocalCameraStopped?: () => void;
  onError: (msg: string) => void;
  onPeerConnectionIssue?: (peerId: string, failed: boolean) => void;
}

export class RtcEngine implements MediaTransport {
  private callbacks: EngineCallbacks;
  private localClientId = "";
  private ice = new RtcIceConfig();
  private settings: AppSettings;
  private mic: LocalMicPipeline;
  private camera = new LocalCameraPipeline();
  private capture = new NativeCaptureBridge();
  private adaptive = new AdaptiveCongestionController();
  private stats = new StreamStatsTracker();
  private screenConfig: StreamConfig | null = null;
  private activeViewers = new Set<string>();
  private watchedPeers = new Set<string>();
  private localPreviewActive = false;
  private peers = new Map<string, PeerSession>();
  private recoveries = new Map<string, BoundedRecovery>();
  private resets = new ResetBudget();
  private failedPeers = new Set<string>();
  private peerVolumes: Record<string, number> = {};
  private deafened = false;
  private windowHidden = false;
  private windowFocused = true;
  private meterTimer: number | null = null;
  private meterTickCount = 0;
  private lastSpeaking: Record<string, boolean> = {};
  private voiceGeneration = 0;
  private voiceJoined = false;
  private micAcquirePromise: Promise<MediaStreamTrack | null> | null = null;
  private signalQueues = new Map<string, Promise<void>>();
  private deviceRecovery = new AudioDeviceRecovery();
  private watchdog: VoiceHealthWatchdog;
  private h264Pub: H264PublishCoordinator;

  constructor(callbacks: EngineCallbacks, initialSettings: AppSettings) {
    this.callbacks = callbacks;
    this.settings = initialSettings;
    this.mic = new LocalMicPipeline(initialSettings);
    this.watchdog = new VoiceHealthWatchdog({
      isVoiceJoined: () => this.voiceJoined,
      peers: () => this.peers.entries(),
      micTrack: () => this.mic.getTrack(),
      peerVolume: (id) => this.peerVolumes[id] ?? APP_CONFIG.audio.defaultPeerVolumePct,
      isDeafened: () => this.deafened,
      outputDeviceId: () => this.settings.outputDeviceId,
    });
    this.h264Pub = new H264PublishCoordinator({
      getSession: (id) => this.peers.get(id), isActiveViewer: (id) => this.activeViewers.has(id),
      activeViewerIds: () => this.activeViewers, getCaptureCodec: () => this.capture.getCodec(),
      getCaptureStream: () => this.capture.getStream(), ensureLocalVideoTrack: () => this.capture.ensureLocalVideoTrack(),
      releaseLocalFallbackVideo: () => { if (!this.shouldDecodeLocalPreview()) this.capture.releaseLocalFallbackVideo(); },
      requestCaptureKeyframe: () => this.capture.requestCaptureKeyframe(),
      attachLegacySenders: (s, stream) => attachScreenSenders(s as PeerSession, stream, this.screenConfig!),
      detachVideoSender: (s) => detachScreenVideoSender(s as PeerSession),
    });
  }

  setIdentity(clientId: string, iceServers: IceServerConfig[] | Promise<IceServerConfig[]>): void {
    this.localClientId = clientId;
    this.ice.set(iceServers);
  }

  setPeerVolumes(volumes: Record<string, number>): void {
    this.peerVolumes = volumes;
    for (const [peerId, s] of this.peers) {
      if (s.audioNodes) applyPeerAudioGain(s.audioNodes, volumes[peerId] ?? APP_CONFIG.audio.defaultPeerVolumePct, this.deafened);
    }
  }

  setPeerVolume(peerId: string, volumePct: number): void {
    this.peerVolumes[peerId] = volumePct;
    const s = this.peers.get(peerId);
    if (s?.audioNodes) applyPeerAudioGain(s.audioNodes, volumePct, this.deafened);
  }

  setWindowHidden(hidden: boolean): void {
    this.windowHidden = hidden;
    if (hidden) this.stopUiMeterTimer();
    else this.startUiMeterTimerIfNeeded();
    this.syncCapturePause();
  }

  setWindowFocused(focused: boolean): void {
    if (this.windowFocused === focused) return;
    this.windowFocused = focused;
    if (this.meterTimer !== null) { this.stopUiMeterTimer(); this.startUiMeterTimerIfNeeded(); }
  }

  private shouldDecodeLocalPreview(): boolean {
    return Boolean(this.screenConfig) && this.capture.getCodec() === "h264" && this.localPreviewActive && !this.windowHidden;
  }

  private syncCapturePause(): void {
    if (this.shouldDecodeLocalPreview()) this.capture.ensureLocalVideoTrack();
    else if (this.capture.getCodec() === "h264" && !this.h264Pub.hasLegacyViewers()) this.capture.releaseLocalFallbackVideo();
    this.capture.setPaused(!(this.activeViewers.size > 0 || (this.localPreviewActive && !this.windowHidden)));
  }

  getLocalStream(): MediaStream | null { return this.capture.getStream(); }
  setLocalPreviewActive(active: boolean): void { this.localPreviewActive = active; this.syncCapturePause(); }

  private async attachMicTrackToPeers(track: MediaStreamTrack, stream: MediaStream): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const s of this.peers.values()) {
      if (s.closed) continue;
      jobs.push((async () => {
        try {
          if (s.voiceSender) {
            await s.voiceSender.replaceTrack(track);
            void applyVoiceSenderPriority(s.voiceSender);
          } else {
            s.voiceSender = s.pc.addTrack(track, stream);
            void applyVoiceSenderPriority(s.voiceSender);
          }
        } catch {
          // Isolate per-peer failure so other peers still receive the microphone track.
        }
      })());
    }
    await Promise.allSettled(jobs);
  }

  async retryMicrophone(): Promise<boolean> {
    const track = await this.mic.acquire(this.callbacks.onError);
    const stream = this.mic.getStream();
    if (!track || !stream) return false;
    await this.attachMicTrackToPeers(track, stream);
    this.startUiMeterTimerIfNeeded();
    return true;
  }

  async updateSettings(next: AppSettings): Promise<void> {
    const outputChanged = next.outputDeviceId !== this.settings.outputDeviceId;
    this.settings = next;
    const updatedTrack = await this.mic.updateSettings(next);
    const micStream = this.mic.getStream();
    if (updatedTrack && micStream) await this.attachMicTrackToPeers(updatedTrack, micStream);
    if (outputChanged) {
      await Promise.allSettled(
        Array.from(this.peers.values()).map((s) => s.audioNodes ? applyPeerOutputDevice(s.audioNodes, next.outputDeviceId) : Promise.resolve())
      );
    }
  }

  setVoiceFlags(muted: boolean, deafened: boolean): void {
    this.deafened = deafened;
    this.mic.setVoiceFlags(muted, deafened);
    for (const [peerId, s] of this.peers) {
      if (s.audioNodes) applyPeerAudioGain(s.audioNodes, this.peerVolumes[peerId] ?? APP_CONFIG.audio.defaultPeerVolumePct, deafened);
    }
  }

  setPttPressed(pressed: boolean): void { this.mic.setPttPressed(pressed); }

  async joinVoiceChannel(channelPeers: PeerState[], preserveExisting = false): Promise<void> {
    primePeerAudioPlayback();
    this.mic.setOnTrackEnded(() => this.deviceRecovery.trigger());
    this.deviceRecovery.start(() => this.recoverAudioDevices());
    const gen = this.voiceJoined ? this.voiceGeneration : ++this.voiceGeneration;
    this.voiceJoined = true;
    this.watchdog.start();
    if (this.ice.pending && (!(await this.ice.pending) || !this.voiceJoined || gen !== this.voiceGeneration)) return;
    if (!this.mic.getStream()) {
      if (!this.micAcquirePromise) {
        const pending = this.mic.acquire(this.callbacks.onError).finally(() => {
          if (this.micAcquirePromise === pending) this.micAcquirePromise = null;
        });
        this.micAcquirePromise = pending;
      }
      const track = await this.micAcquirePromise;
      if (!this.voiceJoined || gen !== this.voiceGeneration) {
        if (!this.voiceJoined && this.micAcquirePromise === null) this.mic.release();
        return;
      }
      const stream = this.mic.getStream();
      if (track && stream) await this.attachMicTrackToPeers(track, stream);
    }
    this.startUiMeterTimerIfNeeded();
    await this.syncPeers(channelPeers, preserveExisting);
  }

  async leaveVoiceChannel(): Promise<void> {
    this.voiceJoined = false; this.voiceGeneration += 1; this.micAcquirePromise = null; this.signalQueues.clear();
    this.watchdog.stop(); this.deviceRecovery.stop(); this.mic.setOnTrackEnded(null);
    this.stopUiMeterTimer(); this.stopCamera(); await this.stopScreenShare();
    this.watchedPeers.clear();
    for (const peerId of Array.from(this.peers.keys())) this.destroyPeer(peerId);
    this.recoveries.clear(); this.resets.clear(); this.mic.release(); this.adaptive.reset(); this.stats.reset();
    this.callbacks.onSpeakingChange({}); this.lastSpeaking = {}; this.callbacks.onVoicePingChange?.(null);
    this.callbacks.onRemoteStreamsChange([]); this.callbacks.onRemoteCameraStreamsChange?.([]);
    this.callbacks.onStreamStats?.({ local: null, remote: {} });
  }

  async syncPeers(channelPeers: PeerState[], preserveExisting = false): Promise<void> {
    const gen = this.voiceGeneration;
    if (!this.voiceJoined) return;
    if (this.ice.pending && (!(await this.ice.pending) || !this.voiceJoined || gen !== this.voiceGeneration)) return;
    if (!this.voiceJoined || gen !== this.voiceGeneration) return;
    const targetIds = new Set(channelPeers.map((p) => p.clientId).filter((id) => id !== this.localClientId));
    if (!preserveExisting) {
      for (const existingId of Array.from(this.peers.keys())) {
        if (!targetIds.has(existingId)) {
          this.activeViewers.delete(existingId); this.watchedPeers.delete(existingId); this.destroyPeer(existingId);
        }
      }
    }
    for (const targetId of targetIds) {
      if (!this.voiceJoined || gen !== this.voiceGeneration) return;
      if (!this.peers.has(targetId)) await this.createPeer(targetId);
    }
    const micTrack = this.mic.getTrack();
    const micStream = this.mic.getStream();
    if (micTrack && micStream) await this.attachMicTrackToPeers(micTrack, micStream);
    if (this.peers.size === 0) this.callbacks.onVoicePingChange?.(null);
    this.syncCapturePause(); this.emitRemoteStreams(); this.emitRemoteCameraStreams();
  }

  private async recoverAudioDevices(): Promise<boolean> {
    return recoverVoiceAudioDevices({
      isVoiceJoined: () => this.voiceJoined, outputDeviceId: () => this.settings.outputDeviceId,
      sessions: () => this.peers.values(), applyOutput: applyPeerOutputDevice, resumeOutput: resumePeerAudioNode,
      isMicLive: () => this.mic.isLive(), acquireMic: () => this.mic.acquire(() => {}),
      micStream: () => this.mic.getStream(), applyMicPriority: applyVoiceSenderPriority,
    });
  }

  resetPeer(peerId: string): void {
    this.activeViewers.delete(peerId); this.recoveries.delete(peerId); this.resets.clear(peerId);
    this.destroyPeer(peerId); this.emitRemoteStreams(); this.emitRemoteCameraStreams();
  }

  private startUiMeterTimerIfNeeded(): void {
    if (this.windowHidden || this.meterTimer !== null) return;
    const ms = this.windowFocused ? APP_CONFIG.audio.meterPollIntervalMs : Math.max(APP_CONFIG.audio.meterPollIntervalMs * 4, 320);
    const pingEvery = Math.max(1, Math.round(2000 / ms));
    this.meterTimer = window.setInterval(() => {
      if (this.windowHidden) return;
      const speaking: Record<string, boolean> = { [this.localClientId]: this.mic.isLocalSpeaking() };
      for (const [peerId, session] of this.peers) {
        speaking[peerId] = !this.deafened && Boolean(session.audioNodes && isPeerAudioActive(session.audioNodes));
      }
      const nextKeys = Object.keys(speaking);
      if (Object.keys(this.lastSpeaking).length !== nextKeys.length || nextKeys.some((k) => this.lastSpeaking[k] !== speaking[k])) {
        this.lastSpeaking = speaking; this.callbacks.onSpeakingChange(speaking);
      }
      this.meterTickCount += 1;
      if (this.meterTickCount % pingEvery === 0 && (this.windowFocused || this.screenConfig)) void this.pollVoicePing();
    }, ms);
  }

  private async pollVoicePing(): Promise<void> {
    if (this.peers.size === 0) {
      this.callbacks.onVoicePingChange?.(null);
      if (!this.screenConfig) { this.callbacks.onStreamStats?.({ local: null, remote: {} }); return; }
    } else {
      const bestRttMs = await this.adaptive.evaluateAll(this.peers, this.screenConfig, (bps) => void this.capture.setCaptureBitrate(bps));
      if (bestRttMs !== null) this.callbacks.onVoicePingChange?.(bestRttMs);
    }
    if (this.callbacks.onStreamStats) {
      const snap = await this.stats.poll(this.peers, this.activeViewers, this.watchedPeers, Boolean(this.screenConfig), () => this.h264Pub.getStats());
      if (snap) this.callbacks.onStreamStats(snap);
    }
  }

  private stopUiMeterTimer(): void {
    if (this.meterTimer !== null) { window.clearInterval(this.meterTimer); this.meterTimer = null; }
  }

  private recoveryFor(peerId: string): BoundedRecovery {
    let budget = this.recoveries.get(peerId);
    if (!budget) { budget = new BoundedRecovery(); this.recoveries.set(peerId, budget); }
    return budget;
  }

  private markConnectionIssue(peerId: string, failed: boolean): void {
    if (!failed) {
      const session = this.peers.get(peerId);
      if (session && session.iceRecoveryTimer !== null) { window.clearTimeout(session.iceRecoveryTimer); session.iceRecoveryTimer = null; }
    }
    const had = this.failedPeers.has(peerId);
    if (failed) this.failedPeers.add(peerId);
    else this.failedPeers.delete(peerId);
    if (had !== failed) this.callbacks.onPeerConnectionIssue?.(peerId, failed);
  }

  private async createPeer(peerId: string): Promise<PeerSession> {
    if (this.peers.has(peerId)) this.destroyPeer(peerId);
    const session = createPeerSession(peerId, {
      localClientId: () => this.localClientId, iceServers: () => this.ice.servers,
      screenConfig: () => this.screenConfig, localScreenStreamId: () => this.capture.getStream()?.id ?? null,
      localCameraStreamId: () => this.camera.getStream()?.id ?? null, settings: () => this.settings,
      peerVolume: (id) => this.peerVolumes[id] ?? APP_CONFIG.audio.defaultPeerVolumePct,
      isDeafened: () => this.deafened, micTrack: () => this.mic.getTrack(), micStream: () => this.mic.getStream(),
      sendSignal: (targetId, payload) => {
        if (this.peers.get(targetId) === session && !session.closed) this.callbacks.sendSignal(targetId, payload);
      },
      emitRemoteStreams: () => this.emitRemoteStreams(), emitRemoteCameraStreams: () => this.emitRemoteCameraStreams(),
      onRecover: (id, kind) => { if (this.peers.get(id) === session && !session.closed) this.recoverPeer(id, kind); },
      onConnectionIssue: (id, failed) => { if (this.peers.get(id) === session && !session.closed) this.markConnectionIssue(id, failed); },
      onH264Ready: (id) => this.h264Pub.onViewerReady(id), onH264NeedKeyframe: (id) => this.h264Pub.onViewerKeyframeRequest(id),
      onH264Unsupported: (id) => this.h264Pub.onViewerUnsupported(id),
      onH264Congestion: (id, c) => this.adaptive.setDataChannelCongestion(id, c, this.screenConfig, (bps) => void this.capture.setCaptureBitrate(bps)),
      enqueueTask: (id, fn) => {
        const prev = this.signalQueues.get(id) ?? Promise.resolve();
        this.signalQueues.set(id, prev.catch(() => {}).then(() => (this.peers.get(id) === session && !session.closed ? fn() : undefined)));
      },
    }, this.recoveryFor(peerId));
    this.peers.set(peerId, session);
    const camStream = this.camera.getStream();
    if (camStream) attachCameraSender(session, camStream);
    if (this.watchedPeers.has(peerId)) session.h264.setWatching(true);
    return session;
  }

  private recoverPeer(peerId: string, kind: PeerRecoveryKind): void {
    runPeerRecovery({
      session: (id) => this.peers.get(id), canReset: (id) => this.resets.canReset(id), noteReset: (id) => this.resets.noteReset(id),
      resetSession: (id) => { void this.resetPeerSession(id); }, markIssue: (id, failed) => this.markConnectionIssue(id, failed),
    }, peerId, kind);
  }

  private async resetPeerSession(peerId: string, restoreViewers = true): Promise<PeerSession> {
    const wasViewer = this.activeViewers.has(peerId);
    this.destroyPeer(peerId);
    const session = await this.createPeer(peerId);
    if (restoreViewers && wasViewer && this.screenConfig) await this.handleViewerWatchRequest(peerId);
    if (session.pc.connectionState === "connected") this.markConnectionIssue(peerId, false);
    this.emitRemoteStreams();
    return session;
  }

  async reconcileAfterReconnect(): Promise<void> {
    for (const peerId of Array.from(this.peers.keys())) await this.reconcilePeer(peerId);
    this.emitRemoteStreams();
  }

  async reconcilePeer(peerId: string): Promise<void> {
    const session = this.peers.get(peerId);
    if (!session) return;
    const needsReset = session.pc.connectionState === "failed" || session.pc.connectionState === "disconnected" || session.pc.signalingState !== "stable";
    if (!needsReset || !session.recovery.canAttempt("reset") || !this.resets.canReset(peerId)) return;
    session.recovery.noteAttempt("reset"); this.resets.noteReset(peerId);
    await this.resetPeerSession(peerId); this.emitRemoteStreams();
  }

  async retryPeer(peerId: string): Promise<boolean> {
    const session = this.peers.get(peerId);
    if (!session) return false;
    this.resets.clear(peerId); session.recovery.markHealthy();
    await this.resetPeerSession(peerId);
    return true;
  }

  async handleSignal(fromPeerId: string, payload: RtcSignalPayload): Promise<void> {
    const gen = this.voiceGeneration;
    const prev = this.signalQueues.get(fromPeerId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(() => this.processSignal(fromPeerId, payload, gen));
    this.signalQueues.set(fromPeerId, next);
    await next;
  }

  private async processSignal(fromPeerId: string, payload: RtcSignalPayload, gen: number): Promise<void> {
    if (!this.voiceJoined || gen !== this.voiceGeneration) return;
    if (this.ice.pending && (!(await this.ice.pending) || !this.voiceJoined || gen !== this.voiceGeneration)) return;
    if (this.micAcquirePromise) await Promise.race([this.micAcquirePromise.catch(() => null), new Promise((r) => window.setTimeout(r, 2500))]);
    if (!this.voiceJoined || gen !== this.voiceGeneration) return;
    const session = this.peers.get(fromPeerId) ?? (await this.createPeer(fromPeerId));
    if (this.peers.get(fromPeerId) !== session || session.closed) return;
    const result = await this.deliverSignal(session, payload);
    if (this.peers.get(fromPeerId) !== session || session.closed) return;
    if (result === "sdp-failed") {
      if (!session.recovery.canAttempt("sdp") || !this.resets.canReset(fromPeerId)) { this.markConnectionIssue(fromPeerId, true); return; }
      session.recovery.noteAttempt("sdp"); this.resets.noteReset(fromPeerId);
      const fresh = await this.resetPeerSession(fromPeerId, false);
      if (!this.voiceJoined || gen !== this.voiceGeneration || this.peers.get(fromPeerId) !== fresh || fresh.closed) return;
      if ((await this.deliverSignal(fresh, payload)) === "sdp-failed") { this.markConnectionIssue(fromPeerId, true); return; }
    }
    if (payload.kind === "offer") await this.restoreActiveViewers();
  }

  private deliverSignal(session: PeerSession, payload: RtcSignalPayload): Promise<SignalResult> {
    return handleSessionSignal(
      this.localClientId, session, payload, () => this.capture.getStream()?.id ?? null,
      () => this.screenConfig?.bitrateMbps ?? APP_CONFIG.stream.defaultReceiveMaxBitrateMbps,
      () => {},
      (targetId, sig) => {
        if (this.peers.get(targetId) === session && !session.closed) this.callbacks.sendSignal(targetId, sig);
      },
      () => this.camera.getStream()?.id ?? null, () => this.emitRemoteCameraStreams()
    );
  }

  private async restoreActiveViewers(): Promise<void> {
    if (this.activeViewers.size === 0 || !this.screenConfig) return;
    for (const viewerId of Array.from(this.activeViewers)) await this.handleViewerWatchRequest(viewerId);
  }

  private handleCodecFallbackToNv12(): void {
    this.h264Pub.reset();
    const stream = this.capture.getStream();
    if (!stream || !this.screenConfig) return;
    for (const viewerId of this.activeViewers) {
      const session = this.peers.get(viewerId);
      if (session) void attachScreenSenders(session, stream, this.screenConfig);
    }
  }

  async startScreenShare(config: StreamConfig): Promise<boolean> {
    const prevViewers = Array.from(this.activeViewers);
    await this.stopScreenShare();
    this.screenConfig = config;
    const stream = await this.capture.start(
      config, () => { void this.stopScreenShare(); this.callbacks.onLocalStreamStopped(); },
      this.callbacks.onError, (buf) => this.h264Pub.broadcastEncodedFrame(buf), () => this.handleCodecFallbackToNv12()
    );
    if (!stream) { this.screenConfig = null; this.localPreviewActive = false; return false; }
    this.localPreviewActive = true;
    for (const viewerId of prevViewers) await this.handleViewerWatchRequest(viewerId);
    this.syncCapturePause();
    return true;
  }

  async stopScreenShare(): Promise<void> {
    this.h264Pub.reset(); this.adaptive.reset(); this.activeViewers.clear(); this.localPreviewActive = false;
    this.callbacks.onStreamViewerCountChange(0);
    for (const session of this.peers.values()) detachScreenSenders(session);
    await this.capture.stop(); this.screenConfig = null; this.stats.reset();
    this.callbacks.onStreamStats?.({ local: null, remote: {} });
  }

  async handleViewerWatchRequest(viewerId: string): Promise<void> {
    const stream = this.capture.getStream();
    if (!stream || !this.screenConfig || !this.peers.has(viewerId)) return;
    this.activeViewers.add(viewerId); this.syncCapturePause();
    this.callbacks.onStreamViewerCountChange(this.activeViewers.size);
    await this.h264Pub.attachViewer(viewerId);
  }

  handleViewerUnwatchRequest(viewerId: string): void {
    this.activeViewers.delete(viewerId); this.h264Pub.removeViewer(viewerId);
    this.adaptive.setDataChannelCongestion(viewerId, false, this.screenConfig, (bps) => void this.capture.setCaptureBitrate(bps));
    const session = this.peers.get(viewerId);
    if (session) detachScreenSenders(session);
    this.syncCapturePause(); this.callbacks.onStreamViewerCountChange(this.activeViewers.size);
  }

  markWatchingPeer(peerId: string, watching: boolean): void {
    const session = this.peers.get(peerId);
    if (watching) {
      this.watchedPeers.add(peerId);
      if (session) { session.h264.setWatching(true); reattachInboundVideo(session); }
    } else {
      this.watchedPeers.delete(peerId);
      if (session) { session.h264.setWatching(false); session.remoteVideoStream = null; }
    }
    this.emitRemoteStreams();
  }

  async startCamera(deviceId?: string, options?: { shareAudio?: boolean; audioDeviceId?: string }): Promise<MediaStream | null> {
    const stream = await this.camera.start(deviceId ?? this.settings.cameraDeviceId, () => {
      this.stopCamera(); this.callbacks.onLocalCameraStopped?.();
    }, options);
    for (const session of this.peers.values()) attachCameraSender(session, stream);
    return stream;
  }

  stopCamera(): void { this.camera.stop(); for (const session of this.peers.values()) detachCameraSender(session); }
  getLocalCameraStream(): MediaStream | null { return this.camera.getStream(); }
  private emitRemoteCameraStreams(): void { this.callbacks.onRemoteCameraStreamsChange?.(collectRemoteCameraEntries(this.peers.entries())); }

  private emitRemoteStreams(): void {
    const entries: RemoteStreamEntry[] = [];
    for (const [peerId, session] of this.peers) {
      if (this.watchedPeers.has(peerId) && session.remoteVideoStream?.getVideoTracks().length) entries.push({ peerId, stream: session.remoteVideoStream });
    }
    this.callbacks.onRemoteStreamsChange(entries);
  }

  private destroyPeer(peerId: string): void {
    this.signalQueues.delete(peerId); this.h264Pub.removeViewer(peerId); this.adaptive.removePeer(peerId);
    this.markConnectionIssue(peerId, false);
    const session = this.peers.get(peerId);
    if (!session) return;
    closePeerSession(session); this.peers.delete(peerId);
  }
}
