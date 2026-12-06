import { useCallback, useEffect, useRef, useState } from "react";
import { Video, VideoOff } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Switch } from "./ui/switch";

interface CameraSettingsCardProps {
  cameras: MediaDeviceInfo[];
  audioInputs: MediaDeviceInfo[];
  cameraDeviceId?: string;
  cameraMirror: boolean;
  cameraShareAudio: boolean;
  cameraAudioDeviceId?: string;
  onChangeDevice: (deviceId: string) => void;
  onChangeMirror: (mirror: boolean) => void;
  onChangeShareAudio: (shareAudio: boolean) => void;
  onChangeAudioDevice: (deviceId: string) => void;
}

export function CameraSettingsCard({
  cameras,
  audioInputs,
  cameraDeviceId,
  cameraMirror,
  cameraShareAudio,
  cameraAudioDeviceId,
  onChangeDevice,
  onChangeMirror,
  onChangeShareAudio,
  onChangeAudioDevice,
}: CameraSettingsCardProps) {
  const { t } = useI18n();
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const stopPreview = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    setPreviewing(false);
  }, []);

  const startPreview = useCallback(async (deviceId?: string) => {
    stopPreview();
    setPreviewError(null);
    const id = deviceId?.trim();
    const base: MediaTrackConstraints = {
      width: { ideal: APP_CONFIG.camera.width },
      height: { ideal: APP_CONFIG.camera.height },
      frameRate: { ideal: APP_CONFIG.camera.fps, max: APP_CONFIG.camera.fps },
    };
    const constraints: MediaTrackConstraints =
      id && id !== "default" ? { ...base, deviceId: { exact: id } } : base;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
      streamRef.current = stream;
      setPreviewing(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setPreviewError(t("errors.cameraFailed", { reason }));
    }
  }, [stopPreview, t]);

  useEffect(() => () => stopPreview(), [stopPreview]);

  useEffect(() => {
    if (previewing && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [previewing]);

  const selectedValue = cameraDeviceId && cameraDeviceId !== "default" ? cameraDeviceId : "default";
  const selectedAudioValue =
    cameraAudioDeviceId && cameraAudioDeviceId !== "default" ? cameraAudioDeviceId : "default";

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
            {t("settings.voice.cameraLabel")}
          </label>
          <Select
            value={selectedValue}
            onValueChange={(v) => {
              const next = v === "default" ? "" : v;
              onChangeDevice(next);
              if (previewing) void startPreview(next);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">{t("settings.voice.cameraDefault")}</SelectItem>
              {cameras.map((cam) => (
                <SelectItem key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || cam.deviceId.slice(0, 12)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {cameras.length === 0 && (
            <div className="mt-1 text-[11px] text-[#80848e]">{t("settings.voice.cameraNoDevices")}</div>
          )}
        </div>

        <button
          type="button"
          onClick={() => (previewing ? stopPreview() : void startPreview(cameraDeviceId))}
          className="flex shrink-0 items-center gap-1.5 rounded-md bg-kordon-red px-3 py-2 text-xs font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25"
        >
          {previewing ? <VideoOff className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5" />}
          {previewing ? t("settings.voice.stopCameraTest") : t("settings.voice.startCameraTest")}
        </button>
      </div>

      {previewing && (
        <div className="overflow-hidden rounded-lg border border-[#2c2e33] bg-[#111214]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`aspect-video w-full object-cover ${cameraMirror ? "scale-x-[-1]" : ""}`}
          />
        </div>
      )}

      {previewError && <div className="text-xs text-kordon-red">{previewError}</div>}

      <div className="flex flex-col gap-3 border-t border-[#2c2e33] pt-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-[#f2f3f5]">
            {t("settings.voice.cameraMirror")}
          </span>
          <Switch checked={cameraMirror} onCheckedChange={onChangeMirror} />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-[#f2f3f5]">
            {t("settings.voice.cameraShareAudio")}
          </span>
          <Switch checked={cameraShareAudio} onCheckedChange={onChangeShareAudio} />
        </div>

        {cameraShareAudio && (
          <div className="min-w-0">
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
              {t("settings.voice.cameraAudioLabel")}
            </label>
            <Select
              value={selectedAudioValue}
              onValueChange={(v) => onChangeAudioDevice(v === "default" ? "" : v)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">{t("settings.voice.systemDefault")}</SelectItem>
                {audioInputs.map((dev) => (
                  <SelectItem key={dev.deviceId} value={dev.deviceId}>
                    {dev.label || dev.deviceId.slice(0, 12)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
    </div>
  );
}
