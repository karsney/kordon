import { useEffect, useState } from "react";
import {
  Volume2,
  MessageSquare,
  LayoutGrid,
  Square,
} from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import type { ChannelInfo, PeerState } from "../types/protocol";
import type { RemoteStreamEntry, StreamStatsSnapshot } from "../lib/rtcEngine";
import { StreamTile, type StageTileItem } from "./StreamTile";
import { VoiceTimerBadge } from "./VoiceTimerBadge";
import { VoicePeerCard } from "./VoicePeerCard";
import { VoiceControlBar } from "./VoiceControlBar";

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
  localCameraOn: boolean;
  localCameraStream: MediaStream | null;
  cameraMirror?: boolean;
  remoteCameraStreams: RemoteStreamEntry[];
  remoteStreams: RemoteStreamEntry[];
  streamStats?: StreamStatsSnapshot;
  watchedPeerIds: string[];
  showSideChat?: boolean;
  showMusicPanel?: boolean;
  musicPlaying?: boolean;
  hasUnreadChat?: boolean;
  /** Sinyal bağlantısı gerçekten koptu; kanal ve medya niyeti korunuyor. */
  reconnecting?: boolean;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleCamera: () => void;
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
  onToggleMusicPanel?: () => void;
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
  localCameraOn,
  localCameraStream,
  cameraMirror = true,
  remoteCameraStreams,
  remoteStreams,
  streamStats,
  watchedPeerIds,
  showSideChat,
  showMusicPanel,
  musicPlaying,
  hasUnreadChat,
  reconnecting = false,
  onToggleMute,
  onToggleDeafen,
  onToggleCamera,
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
  onToggleMusicPanel,
}: VoiceStageViewProps) {
  const { t } = useI18n();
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

  const cameraTiles: StageTileItem[] = [
    ...(localCameraOn && localCameraStream && you
      ? [{
          id: `cam-${you.clientId}`, peerName: you.nickname, label: t("voice.stage.cameraLabel"),
          stream: localCameraStream, isLocal: true, mirrored: cameraMirror, onHide: () => setFocusedTileId(null),
        }]
      : []),
    ...remoteCameraStreams.map((entry) => {
      const peer = peers.find((p) => p.clientId === entry.peerId);
      return {
        id: `cam-${entry.peerId}`, peerName: peer?.nickname || t("voice.stage.defaultPeerName"),
        label: t("voice.stage.cameraLabel"), stream: entry.stream, isLocal: false, onHide: () => setFocusedTileId(null),
      };
    }),
  ];

  const focusedTile = focusedTileId
    ? allTiles.find((t) => t.id === focusedTileId) ?? cameraTiles.find((t) => t.id === focusedTileId) ?? null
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
            const isSelf = peer.clientId === you?.clientId;
            const canManagePeer =
              canModerate &&
              !isSelf &&
              (Boolean(you?.isOwner) || (!peer.isOwner && peer.role !== "admin"));
            const camStream = isSelf
              ? (localCameraOn ? localCameraStream : null)
              : (remoteCameraStreams.find((c) => c.peerId === peer.clientId)?.stream ?? null);
            const camTileId = `cam-${peer.clientId}`;

            return (
              <VoicePeerCard
                key={peer.clientId}
                peer={peer}
                isSelf={isSelf}
                speaking={Boolean(speakingIds[peer.clientId])}
                canManagePeer={canManagePeer}
                hasStreams={hasStreams}
                channelName={channel.name}
                volumePct={peerVolumes[peer.clientId]}
                watching={watchedPeerIds.includes(peer.clientId)}
                failed={failedPeerIds.includes(peer.clientId)}
                localStreaming={localStreaming}
                localPreviewVisible={localPreviewVisible}
                localViewerCount={localViewerCount}
                cameraStream={camStream}
                mirrorSelf={cameraMirror}
                deafened={you?.deafened}
                cameraFocused={focusedTile?.id === camTileId}
                onFocusCamera={camStream ? () => setFocusedTileId((cur) => (cur === camTileId ? null : camTileId)) : undefined}
                onWatchPeer={onWatchPeer}
                onUnwatchPeer={onUnwatchPeer}
                onRetryWatch={onRetryWatch}
                onToggleLocalPreview={onToggleLocalPreview}
                onChangePeerVolume={onChangePeerVolume}
                onKickPeer={onKickPeer}
                onDisconnectVoice={onDisconnectVoice}
                onOpenSettings={onOpenSettings}
              />
            );
          })}
        </div>
      </div>

      <VoiceControlBar
        muted={you?.muted}
        deafened={you?.deafened}
        localCameraOn={localCameraOn}
        localStreaming={localStreaming}
        hasActiveWatches={activeWatchedIds.length > 0}
        showMusicPanel={showMusicPanel}
        musicPlaying={musicPlaying}
        onToggleMute={onToggleMute}
        onToggleDeafen={onToggleDeafen}
        onToggleCamera={onToggleCamera}
        onOpenShareModal={onOpenShareModal}
        onStopStream={onStopStream}
        onStopAllWatches={() => watchedPeerIds.forEach(onUnwatchPeer)}
        onToggleMusicPanel={onToggleMusicPanel}
        onLeaveVoice={onLeaveVoice}
      />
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
