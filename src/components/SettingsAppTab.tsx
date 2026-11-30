import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { Switch } from "./ui/switch";

interface SettingsAppTabProps {
  isTauriEnv: boolean;
  autostart: boolean;
  updateMsg: string;
  onAutostartChange: (v: boolean) => void;
  onCheckUpdates: () => Promise<string>;
  onSetUpdateMsg: (msg: string) => void;
}

/** App version, update check, and Windows startup preferences. */
export function SettingsAppTab({
  isTauriEnv, autostart, updateMsg, onAutostartChange,
  onCheckUpdates, onSetUpdateMsg,
}: SettingsAppTabProps) {
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-bold text-[#f2f3f5]">Uygulama</h2>

      <div className="flex items-center justify-between rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
        <div>
          <div className="text-sm font-semibold text-[#f2f3f5]">Kordon</div>
          <div className="text-xs text-[#80848e]">Sürüm v{APP_CONFIG.appVersion}</div>
        </div>
        <button
          type="button"
          onClick={async () => {
            onSetUpdateMsg("Denetleniyor...");
            onSetUpdateMsg(await onCheckUpdates());
          }}
          className="flex items-center gap-2 rounded-md bg-[#2b2d31] px-4 py-2 text-xs font-semibold text-[#f2f3f5] hover:bg-[#313338]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Güncellemeleri denetle
        </button>
      </div>

      {isTauriEnv && (
        <div className="flex items-center justify-between rounded-xl border border-[#2c2e33] bg-[#232428] p-4">
          <div>
            <div className="text-sm font-medium text-[#f2f3f5]">Windows ile başlat</div>
            <div className="text-xs text-[#80848e]">Bilgisayar açıldığında arka planda tepside başlat</div>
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
