import { useEffect, useRef } from "react";
import { Eye, HeadphoneOff, MicOff, MonitorPlay, SlidersHorizontal } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import type { PeerState } from "../types/protocol";
import { UserAvatar } from "./UserAvatar";
import { UserProfilePopover } from "./UserProfilePopover";

interface VoicePeerCardProps {
  peer: PeerState;
  isSelf: boolean;
  speaking: boolean;
  canManagePeer: boolean;
  hasStreams: boolean;
  channelName: string;
  volumePct?: number;
  watching: boolean;
  failed: boolean;
  localStreaming: boolean;
  localPreviewVisible: boolean;
  localViewerCount: number;
  cameraStream: MediaStream | null;
  mirrorSelf?: boolean;
  deafened?: boolean;
  cameraFocused?: boolean;
  onFocusCamera?: () => void;
  onWatchPeer: (peerId: string) => void;
  onUnwatchPeer: (peerId: string) => void;
  onRetryWatch: (peerId: string) => void;
  onToggleLocalPreview: () => void;
  onChangePeerVolume: (peerId: string, pct: number) => void;
  onKickPeer: (peerId: string) => void;
  onDisconnectVoice: (peerId: string) => void;
  onOpenSettings: () => void;
}

export function VoicePeerCard({
  peer,
  isSelf,
  speaking,
  canManagePeer,
  hasStreams,
  channelName,
  volumePct,
  watching,
  failed,
  localStreaming,
  localPreviewVisible,
  localViewerCount,
  cameraStream,
  mirrorSelf = true,
  deafened = false,
  cameraFocused = false,
  onFocusCamera,
  onWatchPeer,
  onUnwatchPeer,
  onRetryWatch,
  onToggleLocalPreview,
  onChangePeerVolume,
  onKickPeer,
  onDisconnectVoice,
  onOpenSettings,
}: VoicePeerCardProps) {
  const { plural, t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canWatchLive = peer.streaming && !isSelf && !watching;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = cameraStream;
    if (cameraStream) void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [cameraStream]);

  const cardSize = hasStreams ? "h-[116px] w-[176px]" : "h-[196px] w-[264px]";
  const borderClass = speaking
    ? "border-kordon-green/70 bg-[#18191c]"
    : canWatchLive
      ? "border-kordon-red/65 bg-kordon-red/10"
      : "border-[#2c2e33] bg-[#18191c]";

  if (cameraStream) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onFocusCamera}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onFocusCamera?.(); }
        }}
        className={`relative cursor-pointer overflow-hidden rounded-xl border transition-colors ${cardSize} ${borderClass}`}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf || deafened || cameraFocused}
          className={`h-full w-full object-cover ${isSelf && mirrorSelf ? "scale-x-[-1]" : ""}`}
        />
        {peer.streaming && (
          <span className="absolute top-2.5 right-2.5 rounded bg-kordon-red px-1.5 py-0.5 text-[10px] font-bold text-white">
            {t("voice.stage.liveBadge")}
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-white">{peer.nickname}</span>
            {peer.muted && <MicOff className="h-3.5 w-3.5 shrink-0 text-kordon-red" />}
            {peer.deafened && <HeadphoneOff className="h-3.5 w-3.5 shrink-0 text-kordon-red" />}
          </div>
          {canWatchLive && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onWatchPeer(peer.clientId); }}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-kordon-red px-2 py-0.5 text-[10px] font-semibold text-white"
            >
              <MonitorPlay className="h-3 w-3" />
              {t("voice.stage.watchStream")}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center justify-center rounded-xl border transition-colors ${
        hasStreams ? "h-[116px] w-[176px] p-3" : "h-[196px] w-[264px] p-5"
      } ${borderClass}`}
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
        voiceChannelName={channelName}
        volumePct={volumePct ?? APP_CONFIG.audio.defaultPeerVolumePct}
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
            {peer.muted && <MicOff className="h-3.5 w-3.5 shrink-0 text-kordon-red" />}
            {peer.deafened && <HeadphoneOff className="h-3.5 w-3.5 shrink-0 text-kordon-red" />}
          </div>
        </button>
      </UserProfilePopover>

      {failed && !isSelf && (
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
}
