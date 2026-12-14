import type {
  AppSettings,
  IceServerConfig,
  PeerState,
  RtcSignalPayload,
  StreamConfig,
} from "./protocol";

export interface RemoteStreamEntry {
  peerId: string;
  stream: MediaStream;
}

export interface MediaTransport {
  setIdentity(clientId: string, iceServers: IceServerConfig[] | Promise<IceServerConfig[]>): void;
  setPeerVolumes(volumes: Record<string, number>): void;
  setPeerVolume(peerId: string, volumePct: number): void;
  setWindowHidden(hidden: boolean): void;
  setWindowFocused?(focused: boolean): void;
  updateSettings(next: AppSettings): Promise<void>;
  setVoiceFlags(muted: boolean, deafened: boolean): void;
  setPttPressed(pressed: boolean): void;

  joinVoiceChannel(channelPeers: PeerState[], preserveExisting?: boolean): Promise<void>;
  leaveVoiceChannel(): Promise<void>;
  syncPeers(channelPeers: PeerState[], preserveExisting?: boolean): Promise<void>;
  reconcileAfterReconnect(): Promise<void>;
  /** Sağlıklı eş oturumunu bozmadan yalnız gerekirse tazeler. */
  reconcilePeer(peerId: string): Promise<void>;
  retryPeer(peerId: string): Promise<boolean>;
  resetPeer(peerId: string): void;

  handleSignal(fromPeerId: string, payload: RtcSignalPayload): Promise<void>;

  startScreenShare(config: StreamConfig): Promise<boolean>;
  stopScreenShare(): Promise<void>;
  getLocalStream(): MediaStream | null;
  setLocalPreviewActive(active: boolean): void;
  startCamera(
    deviceId?: string,
    options?: { shareAudio?: boolean; audioDeviceId?: string }
  ): Promise<MediaStream | null>;
  stopCamera(): void;
  getLocalCameraStream(): MediaStream | null;
  retryMicrophone(): Promise<boolean>;
  handleViewerWatchRequest(viewerId: string): Promise<void>;
  handleViewerUnwatchRequest(viewerId: string): void;
  markWatchingPeer(peerId: string, watching: boolean): void;
}
