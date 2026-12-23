import {
  EyeOff,
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Music,
  PhoneOff,
  SlidersHorizontal,
  Video,
  VideoOff,
} from "lucide-react";
import { useI18n } from "../i18n";

interface VoiceControlBarProps {
  muted?: boolean;
  deafened?: boolean;
  localCameraOn: boolean;
  localStreaming: boolean;
  hasActiveWatches: boolean;
  showMusicPanel?: boolean;
  musicPlaying?: boolean;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleCamera: () => void;
  onOpenShareModal: () => void;
  onStopStream: () => void;
  onStopAllWatches: () => void;
  onToggleMusicPanel?: () => void;
  onLeaveVoice: () => void;
}

export function VoiceControlBar({
  muted = false,
  deafened = false,
  localCameraOn,
  localStreaming,
  hasActiveWatches,
  showMusicPanel = false,
  musicPlaying = false,
  onToggleMute,
  onToggleDeafen,
  onToggleCamera,
  onOpenShareModal,
  onStopStream,
  onStopAllWatches,
  onToggleMusicPanel,
  onLeaveVoice,
}: VoiceControlBarProps) {
  const { t } = useI18n();

  return (
    <div className="flex shrink-0 items-center justify-center gap-3 pt-1 pb-5">
      <button
        type="button"
        onClick={onToggleMute}
        className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
          muted ? "bg-white text-[#111214]" : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
        }`}
        aria-label={t("voice.stage.microphoneAria")}
      >
        {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
      </button>

      <button
        type="button"
        onClick={onToggleDeafen}
        className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
          deafened ? "bg-white text-[#111214]" : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
        }`}
        aria-label={t("voice.stage.deafenAria")}
      >
        {deafened ? <HeadphoneOff className="h-5 w-5" /> : <Headphones className="h-5 w-5" />}
      </button>

      <button
        type="button"
        onClick={onToggleCamera}
        className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
          localCameraOn
            ? "bg-kordon-green text-[#111214]"
            : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
        }`}
        aria-label={localCameraOn ? t("voice.stage.cameraOn") : t("voice.stage.cameraOff")}
        title={localCameraOn ? t("voice.stage.cameraOn") : t("voice.stage.cameraOff")}
      >
        {localCameraOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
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
        {localStreaming ? <MonitorOff className="h-5 w-5" /> : <MonitorUp className="h-5 w-5" />}
      </button>

      {onToggleMusicPanel && (
        <button
          type="button"
          onClick={onToggleMusicPanel}
          className={`relative flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
            showMusicPanel
              ? "bg-white text-[#111214]"
              : "bg-[#2b2d31] text-[#f2f3f5] hover:bg-[#3a3c42]"
          }`}
          aria-label={t("voice.music.openAria")}
          aria-pressed={showMusicPanel}
          title={t("voice.music.title")}
        >
          <Music className="h-5 w-5" />
          {musicPlaying && (
            <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-[#111214] bg-kordon-green" />
          )}
        </button>
      )}

      {hasActiveWatches && (
        <button
          type="button"
          onClick={onStopAllWatches}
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
  );
}
