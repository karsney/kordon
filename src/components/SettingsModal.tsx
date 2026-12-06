import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X, Keyboard, Mic } from "lucide-react";
import { useI18n } from "../i18n";
import type { ProfileBackup } from "../lib/profileBackup";
import type { AppSettings, HotkeyBinding, UserProfile } from "../types/protocol";
import { useMicTest } from "../hooks/useMicTest";
import type { UpdateCheckStatus } from "../hooks/useAppUpdate";
import { ProfileSettingsTab } from "./ProfileSettingsTab";
import { NotificationSettingsTab } from "./NotificationSettingsTab";
import { SettingsAppTab } from "./SettingsAppTab";
import { CameraSettingsCard } from "./CameraSettingsCard";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

interface SettingsModalProps {
  profile: UserProfile;
  settings: AppSettings;
  onSaveProfile: (nickname: string, avatarColor: string, avatarUrl?: string) => void;
  onSaveSettings: (next: AppSettings) => void;
  onCaptureHotkey: () => Promise<HotkeyBinding | null>;
  onCheckUpdates: () => Promise<UpdateCheckStatus>;
  onRestoreBackup: (backup: ProfileBackup) => void;
  onResetProfile: () => void;
  onClose: () => void;
}

type Category = "profile" | "voice" | "notifications" | "hotkeys" | "app";
const isTauriEnv = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function SettingsModal({
  profile,
  settings,
  onSaveProfile,
  onSaveSettings,
  onCaptureHotkey,
  onCheckUpdates,
  onRestoreBackup,
  onResetProfile,
  onClose,
}: SettingsModalProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<Category>("profile");
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [capturingField, setCapturingField] = useState<
    "ptt" | "mute" | "deafen" | null
  >(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus | null>(null);
  const [autostart, setAutostart] = useState(false);

  useEffect(() => {
    if (!isTauriEnv) return;
    void invoke<boolean>("get_autostart_enabled").then(setAutostart).catch(() => {});
  }, []);
  const {
    testing,
    levelPct,
    autoThresholdPct,
    error: micTestError,
    startTest,
    stopTest,
    syncGateSettings,
  } = useMicTest();

  useEffect(() => {
    if (category !== "voice" && testing) {
      stopTest();
    }
  }, [category, testing, stopTest]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !capturingField) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [capturingField, onClose]);

  useEffect(() => {
    void (async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setMics(
          list.filter(
            (d) =>
              d.kind === "audioinput" &&
              d.deviceId &&
              d.deviceId !== "default" &&
              d.deviceId !== "communications"
          )
        );
        setOutputs(
          list.filter(
            (d) =>
              d.kind === "audiooutput" &&
              d.deviceId &&
              d.deviceId !== "default" &&
              d.deviceId !== "communications"
          )
        );
        setCameras(list.filter((d) => d.kind === "videoinput" && Boolean(d.deviceId)));
      } catch {
        // ignore
      }
    })();
  }, []);

  const patchSettings = (partial: Partial<AppSettings>) => {
    const next = { ...settings, ...partial };
    onSaveSettings(next);
    const deviceOrDspChanged =
      next.micDeviceId !== settings.micDeviceId ||
      next.outputDeviceId !== settings.outputDeviceId ||
      next.noiseSuppression !== settings.noiseSuppression ||
      next.echoCancellation !== settings.echoCancellation ||
      next.autoGainControl !== settings.autoGainControl;
    if (testing && deviceOrDspChanged) {
      void startTest(next);
    } else if (testing) {
      syncGateSettings(
        next.micMode,
        next.autoVadSensitivity,
        next.vadThreshold
      );
    }
  };

  const bindKey = async (field: "ptt" | "mute" | "deafen") => {
    setCapturingField(field);
    const key = await onCaptureHotkey();
    setCapturingField(null);
    if (!key) return;
    if (field === "ptt") patchSettings({ pttHotkey: key });
    if (field === "mute") patchSettings({ muteHotkey: key });
    if (field === "deafen") patchSettings({ deafenHotkey: key });
  };

  const navItem = (id: Category, label: string) => (
    <button
      type="button"
      onClick={() => setCategory(id)}
      className={`w-full rounded-md px-3 py-2 text-left text-sm font-medium transition-colors ${
        category === id
          ? "bg-[#313338] text-[#f2f3f5]"
          : "text-[#b5bac1] hover:bg-[#232428] hover:text-[#f2f3f5]"
      }`}
    >
      {label}
    </button>
  );

  const hotkeyButtonClass =
    "flex h-8 w-[136px] items-center justify-center gap-2 rounded-md bg-[#18191c] px-3 text-xs font-medium text-[#f2f3f5] ring-1 ring-[#2c2e33] hover:ring-kordon-red";

  const renderHotkeyRow = (
    label: string,
    field: "ptt" | "mute" | "deafen",
    binding: HotkeyBinding | null
  ) => (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-[#2c2e33] bg-[#232428] px-4 py-3">
      <span className="min-w-0 truncate text-sm font-medium text-[#f2f3f5]">{label}</span>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => void bindKey(field)}
          className={hotkeyButtonClass}
          aria-label={t("settings.hotkeys.buttonAria", {
            label,
            key: binding?.name || t("settings.hotkeys.notSet"),
          })}
        >
          <Keyboard className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {capturingField === field
              ? t("settings.hotkeys.pressKey")
              : binding?.name || t("settings.hotkeys.notSet")}
          </span>
        </button>
        <span className="flex w-8 shrink-0 justify-end">
          {binding && (
            <button
              type="button"
              onClick={() => patchSettings(
                field === "ptt" ? { pttHotkey: null }
                  : field === "mute" ? { muteHotkey: null }
                    : { deafenHotkey: null }
              )}
              className="text-xs text-[#80848e] hover:text-kordon-red"
            >
              {t("common.actions.delete")}
            </button>
          )}
        </span>
      </div>
    </div>
  );

  return (
    <div className={`fixed inset-x-0 bottom-0 z-40 flex bg-[#1a1b22] ${isTauriEnv ? "top-9" : "top-0"}`}>
      <div className="flex w-60 shrink-0 flex-col border-r border-[#282934] bg-[#121217] px-4 py-8">
        <div className="mb-2 px-3 text-[11px] font-bold uppercase tracking-wider text-[#80848e]">
          {t("settings.title")}
        </div>
        <div className="flex flex-1 flex-col gap-1">
          {navItem("profile", t("settings.tabs.profile"))}
          {navItem("voice", t("settings.tabs.voice"))}
          {navItem("notifications", t("settings.tabs.notifications"))}
          {navItem("hotkeys", t("settings.tabs.hotkeys"))}
          {navItem("app", t("settings.tabs.app"))}
        </div>
      </div>

      <div className="relative flex-1 overflow-y-auto px-10 py-8">
        <button
          type="button"
          onClick={onClose}
          className={`fixed right-8 flex flex-col items-center gap-1 text-[#80848e] hover:text-[#f2f3f5] ${isTauriEnv ? "top-14" : "top-6"}`}
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full border border-[#4e5058]">
            <X className="h-4 w-4" />
          </span>
          <span className="text-[11px] font-semibold">ESC</span>
        </button>

        <div className="max-w-xl">
          {category === "profile" && (
            <ProfileSettingsTab
              nickname={profile.nickname}
              avatarColor={profile.avatarColor}
              avatarUrl={profile.avatarUrl}
              onChange={onSaveProfile}
              onRestoreBackup={onRestoreBackup}
              onResetProfile={onResetProfile}
            />
          )}

          {category === "voice" && (
            <div className="flex flex-col gap-6">
              <h2 className="text-xl font-bold text-[#f2f3f5]">
                {t("settings.tabs.voice")}
              </h2>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                    {t("settings.voice.microphoneLabel")}
                  </label>
                  <Select
                    value={settings.micDeviceId}
                    onValueChange={(v) => patchSettings({ micDeviceId: v })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">{t("settings.voice.systemDefault")}</SelectItem>
                      {mics.map((m) => (
                        <SelectItem key={m.deviceId} value={m.deviceId}>
                          {m.label || m.deviceId.slice(0, 12)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0">
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                    {t("settings.voice.outputLabel")}
                  </label>
                  <Select
                    value={settings.outputDeviceId}
                    onValueChange={(v) => patchSettings({ outputDeviceId: v })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">{t("settings.voice.systemDefault")}</SelectItem>
                      {outputs.map((o) => (
                        <SelectItem key={o.deviceId} value={o.deviceId}>
                          {o.label || o.deviceId.slice(0, 12)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                  {t("settings.voice.inputModeLabel")}
                </label>
                <Select
                  value={settings.micMode}
                  onValueChange={(v) =>
                    patchSettings({ micMode: v as "ptt" | "vad" })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="vad">{t("settings.voice.vadMode")}</SelectItem>
                    <SelectItem value="ptt">{t("settings.voice.pttMode")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {settings.micMode === "vad" && (
                <div className="flex flex-col gap-3 rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-[#f2f3f5]">
                      {t("settings.voice.autoSensitivity")}
                    </span>
                    <Switch
                      checked={settings.autoVadSensitivity}
                      onCheckedChange={(v) =>
                        patchSettings({ autoVadSensitivity: v })
                      }
                    />
                  </div>
                  {!settings.autoVadSensitivity && (
                    <div>
                      <div className="mb-2 flex justify-between text-xs font-semibold text-[#b5bac1]">
                        <span>{t("settings.voice.inputSensitivity")}</span>
                        <span>{t("settings.voice.percentValue", { value: settings.vadThreshold })}</span>
                      </div>
                      <Slider
                        min={5}
                        max={85}
                        step={1}
                        value={[settings.vadThreshold]}
                        onValueChange={([v]) =>
                          patchSettings({ vadThreshold: v })
                        }
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-[#f2f3f5]">
                    {t("settings.voice.micTest")}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      testing ? stopTest() : void startTest(settings)
                    }
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      testing
                        ? "bg-kordon-red text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
                        : "bg-kordon-red text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {testing ? t("settings.voice.stopTest") : t("settings.voice.startTest")}
                  </button>
                </div>

                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#18191c]">
                  <div
                    className="h-full rounded-full bg-kordon-green transition-[width] duration-75"
                    style={{ width: `${levelPct}%` }}
                  />
                  {settings.micMode === "vad" && (
                    <div
                      className="absolute inset-y-0 w-0.5 bg-white/80"
                      style={{
                        left: `${
                          settings.autoVadSensitivity
                            ? autoThresholdPct
                            : settings.vadThreshold
                        }%`,
                      }}
                    />
                  )}
                </div>

                {micTestError && (
                  <div className="mt-2 text-xs text-kordon-red">
                    {micTestError}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-4 rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-[#f2f3f5]">
                    {t("settings.voice.noiseSuppression")}
                  </span>
                  <Switch
                    checked={settings.noiseSuppression}
                    onCheckedChange={(v) =>
                      patchSettings({ noiseSuppression: v })
                    }
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-[#f2f3f5]">
                    {t("settings.voice.echoCancellation")}
                  </span>
                  <Switch
                    checked={settings.echoCancellation}
                    onCheckedChange={(v) =>
                      patchSettings({ echoCancellation: v })
                    }
                  />
                </div>
              </div>

              <CameraSettingsCard
                cameras={cameras}
                audioInputs={mics}
                cameraDeviceId={settings.cameraDeviceId}
                cameraMirror={settings.cameraMirror !== false}
                cameraShareAudio={Boolean(settings.cameraShareAudio)}
                cameraAudioDeviceId={settings.cameraAudioDeviceId}
                onChangeDevice={(cameraDeviceId) => patchSettings({ cameraDeviceId })}
                onChangeMirror={(cameraMirror) => patchSettings({ cameraMirror })}
                onChangeShareAudio={(cameraShareAudio) => patchSettings({ cameraShareAudio })}
                onChangeAudioDevice={(cameraAudioDeviceId) => patchSettings({ cameraAudioDeviceId })}
              />
            </div>
          )}

          {category === "notifications" && (
            <NotificationSettingsTab settings={settings} onPatch={patchSettings} />
          )}

          {category === "hotkeys" && (
            <div className="flex flex-col gap-4">
              <h2 className="mb-2 text-xl font-bold text-[#f2f3f5]">
                {t("settings.tabs.hotkeys")}
              </h2>

              {renderHotkeyRow(t("settings.hotkeys.ptt"), "ptt", settings.pttHotkey)}
              {renderHotkeyRow(t("settings.hotkeys.mute"), "mute", settings.muteHotkey)}
              {renderHotkeyRow(t("settings.hotkeys.deafen"), "deafen", settings.deafenHotkey)}
            </div>
          )}

          {category === "app" && (
            <SettingsAppTab
              isTauriEnv={isTauriEnv}
              autostart={autostart}
              updateStatus={updateStatus}
              onAutostartChange={setAutostart}
              onCheckUpdates={onCheckUpdates}
              onSetUpdateStatus={setUpdateStatus}
            />
          )}
        </div>
      </div>
    </div>
  );
}
