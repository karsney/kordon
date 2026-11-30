import { useEffect, useState } from "react";
import {
  Volume2,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  MonitorUp,
  MonitorOff,
  MonitorPlay,
  MessageSquare,
  PhoneOff,
  LayoutGrid,
  Square,
  Eye,
  EyeOff,
  SlidersHorizontal,
} from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import type { ChannelInfo, PeerState } from "../types/protocol";
import type { RemoteStreamEntry, StreamStatsSnapshot } from "../lib/rtcEngine";
import { UserProfilePopover } from "./UserProfilePopover";
import { UserAvatar } from "./UserAvatar";
import { StreamTile, type StageTileItem } from "./StreamTile";
import { VoiceTimerBadge } from "./VoiceTimerBadge";

interface VoiceStageViewProps {
  channel: ChannelInfo;
  peers: PeerState[];
  you: PeerState | null;
  speakingIds: Record<string, boolean>;
  peerVolumes: Record<string, number>;
  localStreaming: boolean;
  localStream: MediaStream | null;
  localPreviewVisible: boolean;
  localViewerCount: number;
  remoteStreams: RemoteStreamEntry[];
  streamStats?: StreamStatsSnapshot;
  watchedPeerIds: string[];
  showSideChat?: boolean;
  hasUnreadChat?: boolean;
  /** Sinyal bağlantısı gerçekten koptu; kanal ve medya niyeti korunuyor. */
  reconnecting?: boolean;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onOpenShareModal: () => void;
  onStopStream: () => void;
  onToggleLocalPreview: () => void;
  onLeaveVoice: () => void;
  onWatchPeer: (peerId: string) => void;
  onUnwatchPeer: (peerId: string) => void;
  onRetryWatch: (peerId: string) => void;
  failedPeerIds?: string[];
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice: (peerId: string) => void;
  onOpenSettings: () => void;
  onToggleSideChat?: () => void;
}

export function VoiceStageView({
  channel,
  peers,
  you,
  speakingIds,
  peerVolumes,
  localStreaming,
  localStream,
  localPreviewVisible,
  localViewerCount,
  remoteStreams,
  streamStats,
  watchedPeerIds,
  showSideChat,
  hasUnreadChat,
  reconnecting = false,
  onToggleMute,
  onToggleDeafen,
  onOpenShareModal,
  onStopStream,
  onToggleLocalPreview,
  onLeaveVoice,
  onWatchPeer,
  onUnwatchPeer,
  onRetryWatch,
  failedPeerIds = [],
  onChangePeerVolume,
  onKickPeer,
  onDisconnectVoice,
  onOpenSettings,
  onToggleSideChat,
}: VoiceStageViewProps) {
  const { plural, t } = useI18n();
  const [gridMode, setGridMode] = useState<"single" | "multi">("multi");
  const [focusedTileId, setFocusedTileId] = useState<string | null>(null);
  const canModerate = Boolean(you && (you.isOwner || you.role === "admin"));

  const allTiles: StageTileItem[] = [
    ...remoteStreams.map((entry) => {
      const peer = peers.find((p) => p.clientId === entry.peerId);
      return {
        id: entry.peerId,
        peerName: peer?.nickname || t("voice.stage.defaultPeerName"),
        label: peer?.streamInfo?.label,
        stream: entry.stream,
        isLocal: false,
        liveStats: streamStats?.remote[entry.peerId],
        onHide: () => onUnwatchPeer(entry.peerId),
      };
    }),
    ...(localStreaming && localStream && localPreviewVisible && you
      ? [
          {
            id: `local-${you.clientId}`,
            peerName: you.nickname,
            label: you.streamInfo?.label,
            stream: localStream,
            isLocal: true,
            viewerCount: localViewerCount,
            liveStats: streamStats?.local ?? undefined,
            onHide: onToggleLocalPreview,
          },
        ]
      : []),
  ];

  const pendingWatchPeers = peers.filter(
    (p) =>
      (p.streaming || p.streamingPending) &&
      p.clientId !== you?.clientId &&
      watchedPeerIds.includes(p.clientId) &&
      !remoteStreams.some((s) => s.peerId === p.clientId)
  );
  const activeWatchedIds = watchedPeerIds.filter((id) =>
    peers.some((p) => p.clientId === id)
  );

  const focusedTile = focusedTileId
    ? allTiles.find((t) => t.id === focusedTileId) ?? null
    : null;
  const visibleTiles = focusedTile
    ? [focusedTile]
    : gridMode === "single"
      ? allTiles.slice(0, 1)
      : allTiles;
  const hasStreams = visibleTiles.length > 0 || pendingWatchPeers.length > 0;

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[#1a1b22]">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#282934] bg-[#16171f] px-4">
        <div className="flex items-center gap-2.5">
          <Volume2 className="h-5 w-5 text-[#80848e]" />
          <span className="font-semibold text-[#f2f3f5]">{channel.name}</span>
          <VoiceTimerBadge
            startedAt={channel.voiceStartedAt}
            className="rounded-md bg-kordon-green/15 px-2 py-0.5 font-semibold"
          />
          {reconnecting && (
            <span
              role="status"
              aria-live="polite"
              className="ml-1 flex items-center gap-1.5 rounded-md bg-[#f0b232]/15 px-2 py-0.5 text-xs font-medium text-[#f0b232]"
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f0b232]" />
              {t("voice.stage.reconnecting")}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {allTiles.length > 1 && !focusedTile && (
            <div className="flex items-center gap-1 rounded-md bg-[#232428] p-1">
              <button
                type="button"
                onClick={() => setGridMode("single")}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  gridMode === "single"
                    ? "bg-[#313338] text-white"
                    : "text-[#80848e] hover:text-white"
                }`}
              >
                <Square className="mr-1 inline h-3.5 w-3.5" />
                {t("voice.stage.focusMode")}
              </button>
              <button
                type="button"
                onClick={() => setGridMode("multi")}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  gridMode === "multi"
                    ? "bg-[#313338] text-white"
                    : "text-[#80848e] hover:text-white"
                }`}
              >
                <LayoutGrid className="mr-1 inline h-3.5 w-3.5" />
                {t("voice.stage.gridMode")}
              </button>
            </div>
          )}

          {onToggleSideChat && (
            <button
              type="button"
              onClick={onToggleSideChat}
              className={`relative rounded-md p-1.5 transition-colors ${
                showSideChat
                  ? "bg-[#2b2d31] text-[#f2f3f5]"
                  : "text-[#80848e] hover:bg-[#232428] hover:text-[#f2f3f5]"
              }`}
              aria-label={t("voice.stage.toggleSideChatAria")}
            >
              <MessageSquare className="h-5 w-5" />
              {hasUnreadChat && !showSideChat && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-kordon-red" />
              )}
            </button>
          )}
        </div>
      </header>

      <div
        className={
          hasStreams
            ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4"
            : "flex flex-1 flex-col justify-center gap-5 overflow-y-auto p-5"
        }
      >
        {hasStreams && (
          <div
            className={`grid min-h-0 flex-1 gap-3 ${
              visibleTiles.length === 1
                ? "grid-cols-1"
                : "grid-cols-1 lg:grid-cols-2"
            }`}
          >
            {visibleTiles.map((tile, idx) => (
              <StreamTile
                key={tile.id}
                {...tile}
                focused={focusedTile?.id === tile.id}
                isPrimaryForHotkey={focusedTile ? focusedTile.id === tile.id : idx === 0}
                onToggleFocus={() =>
                  setFocusedTileId((cur) => (cur === tile.id ? null : tile.id))
                }
                onChangeSource={tile.isLocal ? onOpenShareModal : undefined}
              />
            ))}
            {pendingWatchPeers.map((pending) => (
              <PendingWatchCard
                key={`connecting-${pending.clientId}`}
                nickname={pending.nickname}
                failed={failedPeerIds.includes(pending.clientId)}
                onRetry={() => onRetryWatch(pending.clientId)}
                onCancel={() => onUnwatchPeer(pending.clientId)}
              />
            ))}
          </div>
        )}

        <div className="flex shrink-0 flex-wrap items-center justify-center gap-3.5">
          {peers.map((peer) => {
            const speaking = Boolean(speakingIds[peer.clientId]);
            const isSelf = peer.clientId === you?.clientId;
            const canManagePeer =
              canModerate &&
              !isSelf &&
              (Boolean(you?.isOwner) || (!peer.isOwner && peer.role !== "admin"));
            const watching = watchedPeerIds.includes(peer.clientId);
            const canWatchLive = peer.streaming && !isSelf && !watching;

            return (
              <div
                key={peer.clientId}
                className={`relative flex flex-col items-center justify-center rounded-xl border transition-colors ${
                  hasStreams ? "h-[116px] w-[176px] p-3" : "h-[196px] w-[264px] p-5"
                } ${
                  speaking
                    ? "border-kordon-green/70 bg-[#18191c]"
                    : canWatchLive
                      ? "border-kordon-red/65 bg-kordon-red/10"
                      : "border-[#2c2e33] bg-[#18191c]"
                }`}
              >
                {peer.streaming && (
                  <span className="absolute top-2.5 right-2.5 rounded bg-kordon-red px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {t("voice.stage.liveBadge")}
                  </span>
                )}

                <UserProfilePopover
                  peer={peer}
                  isSelf={isSelf}
                  isOwner={canManagePeer}
                  voiceChannelName={channel.name}
                  volumePct={
                    peerVolumes[peer.clientId] ??
                    APP_CONFIG.audio.defaultPeerVolumePct
                  }
                  side="top"
                  onChangeVolume={onChangePeerVolume}
                  onKickPeer={onKickPeer}
                  onDisconnectVoice={onDisconnectVoice}
                  onEditProfile={onOpenSettings}
                >
                  <button
                    type="button"
                    className="flex max-w-full cursor-pointer flex-col items-center focus:outline-none"
                  >
                    <UserAvatar
                      nickname={peer.nickname}
                      avatarColor={peer.avatarColor}
                      avatarUrl={peer.avatarUrl}
                      size={hasStreams ? "lg" : "xl"}
                      speaking={speaking}
                      ringOffsetClass="ring-offset-[#18191c]"
                    />

                    <div className="mt-2.5 flex max-w-full items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-[#f2f3f5] hover:text-white">
                        {peer.nickname}
                      </span>
                      {peer.muted && (
                        <MicOff className="h-3.5 w-3.5 shrink-0 text-kordon-red" />
                      )}
                      {peer.deafened && (
                        <HeadphoneOff className="h-3.5 w-3.5 shrink-0 text-kordon-red" />
                      )}
                    </div>
                  </button>
                </UserProfilePopover>

                {failedPeerIds.includes(peer.clientId) && !isSelf && (
                  <button
                    type="button"
                    onClick={() => onRetryWatch(peer.clientId)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-kordon-red/60 bg-kordon-red/10 px-2.5 py-1 text-[11px] font-semibold text-[#f2f3f5] hover:bg-kordon-red"
                    title={t("voice.stage.retryVoiceTitle")}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    {t("voice.stage.refreshConnection")}
                  </button>
                )}

                {canWatchLive && (
                  <button
                    type="button"
                    onClick={() => onWatchPeer(peer.clientId)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-kordon-red px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25"
                    title={peer.streamInfo?.label || t("voice.stage.screenShareFallback")}
                  >
                    <MonitorPlay className="h-3.5 w-3.5" />
                    {t("voice.stage.watchStream")}
                  </button>
                )}

                {peer.streaming && !isSelf && watching && (
                  <button
                    type="button"
                    onClick={() => onUnwatchPeer(peer.clientId)}
                    className="mt-1.5 rounded bg-[#2b2d31] px-2.5 py-0.5 text-[11px] font-medium text-[#b5bac1] hover:bg-kordon-red hover:text-white"
                  >
                    {t("voice.stage.stopWatching")}
                  </button>
                )}

                {isSelf && localStreaming && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <span className="text-[11px] text-[#80848e]">
                      {localViewerCount > 0
                        ? plural(localViewerCount, "voice.stage.viewerCountOne", "voice.stage.viewerCountOther")
                        : t("voice.stage.waitingViewers")}
                    </span>
                    {!localPreviewVisible && (
                      <button
                        type="button"
                        onClick={onToggleLocalPreview}
                        className="flex items-center gap-1 rounded bg-[#2b2d31] px-2 py-0.5 text-[11px] font-medium text-[#f2f3f5] hover:bg-[#313338]"
                      >
                        <Eye className="h-3 w-3" />
                        {t("voice.stage.preview")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-center gap-3 pt-1 pb-5">
        <button
          type="button"
          onClick={onToggleMute}
          className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
            you?.muted
              ? "bg-white text-[#111214]"
              : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
          }`}
          aria-label={t("voice.stage.microphoneAria")}
        >
          {you?.muted ? (
            <MicOff className="h-5 w-5" />
          ) : (
            <Mic className="h-5 w-5" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleDeafen}
          className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
            you?.deafened
              ? "bg-white text-[#111214]"
              : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
          }`}
          aria-label={t("voice.stage.deafenAria")}
        >
          {you?.deafened ? (
            <HeadphoneOff className="h-5 w-5" />
          ) : (
            <Headphones className="h-5 w-5" />
          )}
        </button>

        {localStreaming && (
          <button
            type="button"
            onClick={onOpenShareModal}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-[#2b2d31] text-[#f2f3f5] transition-colors hover:bg-kordon-red"
            aria-label={t("voice.stage.streamSourceQualityAria")}
            title={t("voice.stage.streamSourceQualityTitle")}
          >
            <SlidersHorizontal className="h-5 w-5" />
          </button>
        )}

        <button
          type="button"
          onClick={localStreaming ? onStopStream : onOpenShareModal}
          className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
            localStreaming
              ? "bg-kordon-green text-[#111214]"
              : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
          }`}
          aria-label={localStreaming ? t("voice.stage.stopStream") : t("voice.stage.shareScreen")}
        >
          {localStreaming ? (
            <MonitorOff className="h-5 w-5" />
          ) : (
            <MonitorUp className="h-5 w-5" />
          )}
        </button>

        {activeWatchedIds.length > 0 && (
          <button
            type="button"
            onClick={() => watchedPeerIds.forEach(onUnwatchPeer)}
            className="flex h-12 items-center gap-2 rounded-full border border-kordon-red/60 bg-[#23242e] px-4 text-xs font-semibold text-white transition-colors hover:bg-kordon-red"
            aria-label={t("voice.stage.stopWatchingAria")}
            title={t("voice.stage.stopWatchingAria")}
          >
            <EyeOff className="h-4 w-4" />
            <span>{t("voice.stage.stopWatching")}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onLeaveVoice}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-kordon-red text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25"
          aria-label={t("voice.stage.leaveAria")}
        >
          <PhoneOff className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

/**
 * Yayın beklerken sonsuz dönen gösterge yerine sınırlı süre sonra kurtarılabilir
 * sade bir durum sunar: tek "Yeniden Dene" (motor tarafında bütçeli) + İptal.
 */
function PendingWatchCard({
  nickname, failed, onRetry, onCancel,
}: {
  nickname: string; failed: boolean; onRetry: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    setStalled(false);
    const timer = window.setTimeout(() => setStalled(true), APP_CONFIG.stream.watchConnectTimeoutMs);
    return () => window.clearTimeout(timer);
  }, [nickname]);

  const problem = failed || stalled;

  return (
    <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 rounded-xl border border-[#2c2e33] bg-[#111214] p-6">
      {problem ? (
        <>
          <div className="text-sm font-semibold text-[#f2f3f5]">
            {t("voice.stage.watchFailed", { name: nickname })}
          </div>
          <div className="max-w-[280px] text-center text-xs text-[#80848e]">
            {t("voice.stage.watchFailedHint")}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="rounded-md bg-kordon-red px-3 py-1 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
            >
              {t("common.actions.retry")}
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="rounded-md bg-[#2b2d31] px-3 py-1 text-xs font-medium text-[#dbdee1] hover:bg-[#3a3c42]"
            >
              {t("common.actions.cancel")}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-kordon-red border-t-transparent" />
          <div className="text-sm font-semibold text-[#f2f3f5]">
            {t("voice.stage.connectingWatch", { name: nickname })}
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md bg-[#2b2d31] px-3 py-1 text-xs font-medium text-[#dbdee1] hover:bg-kordon-red hover:text-white"
          >
            {t("common.actions.cancel")}
          </button>
        </>
      )}
    </div>
  );
}
