import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n, type LanguagePreference } from "../i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Switch } from "./ui/switch";

interface SettingsAppTabProps {
  isTauriEnv: boolean;
  autostart: boolean;
  updateMsg: string;
  onAutostartChange: (v: boolean) => void;
  onCheckUpdates: () => Promise<string>;
  onSetUpdateMsg: (msg: string) => void;
}

/** App version, language selection, update check, and Windows startup preferences. */
export function SettingsAppTab({
  isTauriEnv, autostart, updateMsg, onAutostartChange,
  onCheckUpdates, onSetUpdateMsg,
}: SettingsAppTabProps) {
  const { preference, setLanguage, t } = useI18n();

  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-bold text-[#f2f3f5]">{t("settings.app.title")}</h2>

      <div className="flex items-center justify-between rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
        <div>
          <div className="text-sm font-semibold text-[#f2f3f5]">{t("settings.app.brandName")}</div>
          <div className="text-xs text-[#80848e]">
            {t("settings.app.version", { version: APP_CONFIG.appVersion })}
          </div>
        </div>
        <button
          type="button"
          onClick={async () => {
            onSetUpdateMsg(t("settings.app.checkingUpdates"));
            onSetUpdateMsg(await onCheckUpdates());
          }}
          className="flex items-center gap-2 rounded-md bg-[#2b2d31] px-4 py-2 text-xs font-semibold text-[#f2f3f5] hover:bg-[#313338]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {t("settings.app.checkUpdates")}
        </button>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#f2f3f5]">{t("settings.app.languageLabel")}</div>
          <div className="text-xs text-[#80848e]">{t("settings.app.languageDesc")}</div>
        </div>
        <Select
          value={preference}
          onValueChange={(v) => setLanguage(v as LanguagePreference)}
        >
          <SelectTrigger className="w-44 shrink-0" aria-label={t("settings.app.languageLabel")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("settings.app.languageAuto")}</SelectItem>
            <SelectItem value="en">{t("settings.app.languageEn")}</SelectItem>
            <SelectItem value="tr">{t("settings.app.languageTr")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isTauriEnv && (
        <div className="flex items-center justify-between rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
          <div>
            <div className="text-sm font-medium text-[#f2f3f5]">{t("settings.app.autostartLabel")}</div>
            <div className="text-xs text-[#80848e]">{t("settings.app.autostartDesc")}</div>
          </div>
          <Switch
            checked={autostart}
            onCheckedChange={(v) => {
              onAutostartChange(v);
              void invoke("set_autostart_enabled", { enabled: v }).catch(() => onAutostartChange(!v));
            }}
          />
        </div>
      )}

      {updateMsg && <span className="text-xs text-[#b5bac1]">{updateMsg}</span>}
    </div>
  );
}
