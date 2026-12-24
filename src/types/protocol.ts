import type { LanguagePreference } from "../i18n/types";

export interface SavedRoomRef {
  roomId: string;
  name: string;
  inviteCode: string;
  serverUrl?: string;
  iconUrl?: string;
  lastJoinedAt: number;
}

export interface HotkeyBinding {
  vk: number;
  name: string;
}

export type PresenceStatus = "online" | "idle" | "dnd" | "invisible";

export interface GameActivity {
  name: string;
  startedAt: number;
  detail?: string;
}

export interface UserProfile {
  clientId: string;
  clientSecret?: string;
  serverSecrets?: Record<string, string>;
  nickname: string;
  avatarColor: string;
  avatarUrl?: string;
  presenceStatus?: PresenceStatus;
}

export interface AppSettings {
  serverUrl: string;
  micMode: "ptt" | "vad";
  autoVadSensitivity: boolean;
  vadThreshold: number; // 0..100
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  micDeviceId: string;
  outputDeviceId: string;
  cameraDeviceId?: string;
  cameraMirror?: boolean;
  cameraShareAudio?: boolean;
  cameraAudioDeviceId?: string;
  pttHotkey: HotkeyBinding | null;
  muteHotkey: HotkeyBinding | null;
  deafenHotkey: HotkeyBinding | null;
  soundEffects: boolean;
  soundVolume: number; // 0..1
  muteNormalMessageSounds?: boolean;
  /** Flash the taskbar when the window is hidden or unfocused. */
  desktopAttention?: boolean;
  /** Show numeric unread badges on channel rows and server icons. */
  showUnreadBadges?: boolean;
  /** Play the mention cue for personal and @all mentions. */
  mentionSound?: boolean;
  /** Play a cue when someone else joins or leaves a voice channel. */
  peerPresenceSound?: boolean;
  /** Play a cue when someone else starts or stops streaming. */
  streamSound?: boolean;
  /** Play a cue when a viewer joins or leaves your stream. */
  viewerSound?: boolean;
  /** Treat @all / @herkes as a normal message for unread and sound purposes. */
  suppressBroadcastMention?: boolean;
  /** Interface language preference (`"auto"` follows system locale). */
  language?: LanguagePreference;
  serverNotifications?: Record<string, ServerNotificationPreference>;
}

export interface ServerNotificationPreference {
  muted?: boolean;
  mode?: "all" | "mentions" | "off";
}

export type StreamPresetId = "720p" | "1080p" | "1440p" | "source";

export interface StreamConfig {
  sourceId: number;
  sourceKind: "monitor" | "window";
  sourceTitle: string;
  sourcePid?: number | null;
  shareAudio: boolean;
  preset: StreamPresetId;
  width: number;
  height: number;
  fps: 30 | 60;
  bitrateMbps: number;
}

export interface CaptureSource {
  id: number;
  kind: "monitor" | "window";
  title: string;
  appName: string;
  pid?: number | null;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

export type RoleId = "owner" | "admin" | "member";
export type ChannelAccessLevel = "everyone" | "admin" | "owner";

export interface ChannelInfo {
  id: string;
  name: string;
  kind: "text" | "voice";
  order: number;
  minRole?: ChannelAccessLevel;
  hasPin?: boolean;
  unlocked?: boolean;
  voiceStartedAt?: number | null;
}

export interface PeerState {
  clientId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  presenceStatus?: PresenceStatus;
  activity?: GameActivity | null;
  channelId: string | null;
  muted: boolean;
  deafened: boolean;
  streaming: boolean;
  /**
   * Soketi kısa süre kopan yayıncı geri döndü; yayının sürüp sürmediği henüz
   * bilinmiyor. `streaming === false` bilinçli durdurma sayılmamalıdır.
   */
  streamingPending?: boolean;
  /**
   * Yetkili bu üyenin ses bağlantısını kesti. Otomatik yeniden bağlanma eski
   * ses kanalını geri yüklemez; üye açıkça bir kanala katılabilir.
   */
  voiceRestoreBlocked?: boolean;
  streamInfo?: {
    label: string;
    fps: number;
    bitrateMbps: number;
    viewerCount: number;
  };
  isOwner: boolean;
  role?: RoleId;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

export interface ChatReplyRef {
  id: string;
  clientId?: string;
  nickname: string;
  text: string;
}

export interface ChatMessage {
  mentionIds?: Record<string, string>;
  id: string;
  channelId: string;
  clientId: string;
  nickname: string;
  avatarColor?: string;
  text: string;
  imageDataUrl?: string;
  attachment?: ChatAttachment;
  replyTo?: ChatReplyRef;
  reactions?: Record<string, string[]>;
  createdAt: number;
  editedAt?: number;
}

export interface RoomMember {
  clientId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  isOwner: boolean;
  role?: RoleId;
  lastSeenAt: number;
}

export interface RejoinRequest {
  clientId: string;
  nickname: string;
  avatarColor?: string;
  avatarUrl?: string;
  requestedAt: number;
}

export type MusicProvider = "youtube" | "soundcloud" | "audio";

export interface MusicQueueItem {
  id: string;
  provider?: MusicProvider;
  videoId: string;
  sourceUrl?: string;
  thumbnailUrl?: string;
  title: string;
  author: string;
  addedById: string;
  addedByName: string;
  addedAt: number;
}

export type SavedPlaylistKind = "youtube-playlist" | "soundcloud" | "audio";

export interface SavedMusicPlaylist {
  id: string;
  name: string;
  url: string;
  listId?: string;
  kind?: SavedPlaylistKind;
  addedBy: string;
  addedByClientId: string;
  createdAt: number;
}

export interface VoiceMusicState {
  current: MusicQueueItem | null;
  queue: MusicQueueItem[];
  history?: MusicQueueItem[];
  playing: boolean;
  positionSec: number;
  updatedAt: number;
}

export interface RoomSnapshot {
  roomId: string;
  name: string;
  inviteCode: string;
  iconUrl?: string;
  hasPin?: boolean;
  ownerId: string;
  channels: ChannelInfo[];
  peers: PeerState[];
  members?: RoomMember[];
  rejoinRequests?: RejoinRequest[];
  messages: ChatMessage[];
  voiceMusic?: Record<string, VoiceMusicState>;
  musicPlaylists?: SavedMusicPlaylist[];
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface RtcSignalPayload {
  kind: "offer" | "answer" | "ice";
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  screenStreamId?: string | null;
  cameraStreamId?: string | null;
}

export type ClientToServerMessage =
  | {
      type: "hello";
      clientId: string;
      clientSecret?: string;
      nickname: string;
      avatarColor?: string;
      avatarUrl?: string;
      presenceStatus?: PresenceStatus;
      activity?: GameActivity | null;
      action: "create" | "join" | "reconnect";
      roomName?: string;
      inviteCode?: string;
      roomId?: string;
      pin?: string;
      locale?: string;
      voiceChannelId?: string | null;
      /** Yeniden bağlanmada yerel mute/deafen durumunu korur (eski istemcide yok). */
      muted?: boolean;
      deafened?: boolean;
    }
  | {
      type: "update-profile";
      nickname: string;
      avatarColor?: string;
      avatarUrl?: string;
    }
  | {
      type: "presence-update";
      presenceStatus: PresenceStatus;
      activity?: GameActivity | null;
    }
  | { type: "join-channel"; channelId: string | null }
  | { type: "voice-state"; muted: boolean; deafened: boolean }
  | {
      type: "stream-state";
      streaming: boolean;
      streamInfo?: PeerState["streamInfo"];
    }
  | { type: "stream-watch"; targetPeerId: string }
  | { type: "stream-unwatch"; targetPeerId: string }
  | {
      type: "rtc-signal";
      targetPeerId: string;
      payload: RtcSignalPayload;
    }
  | {
      type: "chat-send";
      channelId: string;
      text: string;
      imageDataUrl?: string;
      attachment?: ChatAttachment;
      replyTo?: ChatReplyRef;
    }
  | { type: "chat-edit"; messageId: string; text: string }
  | { type: "chat-delete"; messageId: string }
  | { type: "chat-react"; messageId: string; emoji: string }
  | { type: "channel-create"; name: string; kind: "text" | "voice"; minRole?: ChannelAccessLevel; pin?: string | null }
  | { type: "channel-rename"; channelId: string; name: string }
  | { type: "channel-update"; channelId: string; name?: string; minRole?: ChannelAccessLevel; pin?: string | null }
  | { type: "channel-unlock"; channelId: string; pin: string }
  | { type: "channel-delete"; channelId: string; pin?: string; requestId?: string }
  | { type: "room-update"; name?: string; iconUrl?: string | null; pin?: string | null }
  | { type: "member-set-role"; targetClientId: string; role: "admin" | "member" }
  | { type: "transfer-ownership"; targetClientId: string }
  | { type: "move-peer"; targetPeerId: string; targetChannelId: string }
  | { type: "voice-disconnect"; targetPeerId: string }
  | { type: "rotate-invite" }
  | { type: "kick-peer"; targetPeerId: string }
  | { type: "rejoin-decision"; targetClientId: string; approve: boolean }
  | { type: "leave-room" }
  | { type: "typing"; channelId: string }
  | {
      type: "music-action";
      channelId: string;
      action:
        | "enqueue"
        | "enqueue-batch"
        | "replace-batch"
        | "play"
        | "pause"
        | "seek"
        | "skip"
        | "jump"
        | "play-next"
        | "reorder"
        | "shuffle"
        | "remove"
        | "clear"
        | "clear-history"
        | "ended";
      videoId?: string;
      url?: string;
      sourceUrl?: string;
      thumbnailUrl?: string;
      title?: string;
      author?: string;
      items?: Array<{
        provider?: MusicProvider;
        videoId?: string;
        sourceUrl?: string;
        thumbnailUrl?: string;
        title?: string;
        author?: string;
      }>;
      positionSec?: number;
      itemId?: string;
      expectedItemId?: string;
      targetItemId?: string;
      position?: "before" | "after";
    }
  | {
      type: "music-playlist";
      action: "save" | "rename" | "delete";
      id?: string;
      name?: string;
      url?: string;
    }
  | { type: "ping"; ts: number };

export type ServerToClientMessage =
  | { type: "room-snapshot"; snapshot: RoomSnapshot; you: PeerState; mediaToken?: string; serverNow?: number }
  | { type: "room-updated"; name: string; iconUrl?: string; hasPin?: boolean }
  | { type: "ownership-transferred"; ownerId: string; previousOwnerId: string }
  | { type: "peer-joined"; peer: PeerState }
  | { type: "peer-updated"; peer: PeerState }
  | { type: "peer-resumed"; peer: PeerState }
  | { type: "peer-left"; clientId: string }
  | { type: "channels-updated"; channels: ChannelInfo[] }
  | { type: "channel-unlocked"; channelId: string; messages: ChatMessage[] }
  | { type: "members-updated"; members: RoomMember[] }
  | { type: "rejoin-pending"; roomId: string; roomName: string }
  | { type: "rejoin-rejected"; roomId: string; roomName: string }
  | { type: "rejoin-requests-updated"; requests: RejoinRequest[] }
  | { type: "invite-rotated"; inviteCode: string }
  | { type: "chat-message"; message: ChatMessage }
  | { type: "chat-updated"; message: ChatMessage }
  | { type: "chat-deleted"; messageId: string }
  | { type: "peer-typing"; channelId: string; clientId: string; nickname: string }
  | { type: "music-updated"; channelId: string; state: VoiceMusicState | null; serverNow?: number }
  | { type: "music-playlists-updated"; playlists: SavedMusicPlaylist[] }
  | { type: "stream-watch-request"; viewerId: string }
  | { type: "stream-unwatch-request"; viewerId: string }
  | {
      type: "rtc-signal";
      fromPeerId: string;
      payload: RtcSignalPayload;
    }
  | { type: "kicked"; code?: string; reason: string }
  | {
      type: "error";
      code: string;
      message: string;
      remaining?: number;
      retryAfterMs?: number;
      channelId?: string;
      requestId?: string;
    }
  | { type: "pong"; ts: number };
