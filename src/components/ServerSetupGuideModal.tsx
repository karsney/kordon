import { useEffect, useRef, useState } from "react";
import { CircleCheck, Cloud, ExternalLink, LoaderCircle } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import { buildCloudflareDeployUrl, parseSetupServerUrl, probeSetupServer } from "../lib/serverSetup";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

interface ServerSetupGuideModalProps {
  open: boolean;
  currentServerUrl: string;
  onClose: () => void;
  onSaveServerUrl: (url: string) => void;
  onCreateRoom: (name: string, serverUrl: string) => void;
  onOpenExternalUrl: (url: string) => void;
}

type SetupState = "idle" | "checking" | "invalid" | "unreachable" | "incompatible" | "ready";
type SetupErrorState = Extract<SetupState, "invalid" | "unreachable" | "incompatible">;

const cloudflareDeployUrl = buildCloudflareDeployUrl(APP_CONFIG.server.cloudflareRepository);

export function ServerSetupGuideModal({
  open,
  currentServerUrl,
  onClose,
  onSaveServerUrl,
  onCreateRoom,
  onOpenExternalUrl,
}: ServerSetupGuideModalProps) {
  const { t } = useI18n();
  const [rawUrl, setRawUrl] = useState(currentServerUrl);
  const [roomName, setRoomName] = useState("");
  const [state, setState] = useState<SetupState>("idle");
  const checking = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setRawUrl(currentServerUrl);
      setRoomName("");
      setState("idle");
    }
    return () => checking.current?.abort();
  }, [open, currentServerUrl]);

  const verifiedUrl = state === "ready" ? parseSetupServerUrl(rawUrl) : "";
  const error =
    state === "invalid" || state === "unreachable" || state === "incompatible"
      ? t(`modals.serverSetup.errors.${state as SetupErrorState}`)
      : "";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifiedUrl) {
      const name = roomName.trim();
      if (!name) return;
      onCreateRoom(name, verifiedUrl);
      onClose();
      return;
    }
    if (state === "checking") return;
    const url = parseSetupServerUrl(rawUrl);
    if (!url) {
      setState("invalid");
      return;
    }
    const controller = new AbortController();
    checking.current = controller;
    setState("checking");
    const result = await probeSetupServer(url, {
      signal: controller.signal,
      timeoutMs: APP_CONFIG.server.setupProbeTimeoutMs,
    });
    if (checking.current === controller && !controller.signal.aborted && result !== "cancelled") {
      checking.current = null;
      setState(result);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="kordon-setup-entrance max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-kordon-red" />
            {t("modals.serverSetup.title")}
          </DialogTitle>
          <DialogDescription>{t("modals.serverSetup.description")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3 text-xs text-[#b5bac1]">
          {cloudflareDeployUrl && (
            <div className="space-y-2.5 rounded-lg border border-[#2c2e33] bg-[#18191c] p-3.5">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-kordon-red text-[11px] font-bold text-white">
                  1
                </span>
                <span className="text-sm font-semibold text-[#f2f3f5]">
                  {t("modals.serverSetup.step1Title")}
                </span>
              </div>
              <p className="leading-relaxed">{t("modals.serverSetup.deployHint")}</p>
              <button
                type="button"
                onClick={() => onOpenExternalUrl(cloudflareDeployUrl)}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-kordon-red px-3 text-sm font-semibold text-white transition-colors hover:bg-[#a51919] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300"
              >
                {t("modals.serverSetup.deployCloudflare")} <ExternalLink aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="space-y-2.5 rounded-lg border border-[#2c2e33] bg-[#18191c] p-3.5">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2b2d31] text-[11px] font-bold text-[#f2f3f5]">
                2
              </span>
              <label htmlFor="setup-server-address" className="text-sm font-semibold text-[#f2f3f5]">
                {t("modals.serverSetup.step2Title")}
              </label>
            </div>
            <p className="leading-relaxed">
              {t("modals.serverSetup.step2Hint", { domain: APP_CONFIG.server.workersDevHost })}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                id="setup-server-address"
                value={rawUrl}
                onChange={(e) => {
                  checking.current?.abort();
                  setRawUrl(e.target.value);
                  setState("idle");
                }}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "setup-server-error" : undefined}
                placeholder={APP_CONFIG.server.exampleHost}
                autoFocus={!cloudflareDeployUrl}
                className="h-10 min-w-0 flex-1 rounded-md border border-[#2c2e33] bg-[#111214] px-3 font-mono text-xs text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
              {!verifiedUrl && (
                <button
                  type="submit"
                  disabled={state === "checking"}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#2b2d31] px-4 text-xs font-semibold text-[#f4f4f6] transition-colors hover:bg-[#35373e] disabled:opacity-50"
                >
                  {state === "checking" && <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />}
                  {state === "checking" ? t("modals.serverSetup.testingConnection") : t("modals.serverSetup.testConnection")}
                </button>
              )}
            </div>
            {error && <p id="setup-server-error" role="alert" className="text-xs text-red-300">{error}</p>}
            {verifiedUrl && (
              <p role="status" className="flex items-center gap-1.5 font-medium text-kordon-green">
                <CircleCheck aria-hidden="true" className="h-4 w-4" />
                {t("modals.serverSetup.verifiedStatus")}
              </p>
            )}
          </div>

          {verifiedUrl && (
            <div className="kordon-setup-entrance space-y-2.5 rounded-lg border border-kordon-green/40 bg-[#18191c] p-3.5">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-kordon-green text-[11px] font-bold text-[#111214]">
                  3
                </span>
                <label htmlFor="setup-server-name" className="text-sm font-semibold text-[#f2f3f5]">
                  {t("modals.serverSetup.step3Title")}
                </label>
              </div>
              <input
                id="setup-server-name"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={t("common.welcome.serverNamePlaceholder")}
                maxLength={32}
                autoFocus
                className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#111214] px-3 text-sm text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
              <p className="leading-relaxed">
                {t("modals.serverSetup.copyInviteBefore")}
                <strong>{t("modals.serverSetup.copyInviteAction")}</strong>
                {t("modals.serverSetup.copyInviteAfter")}
              </p>
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onSaveServerUrl(verifiedUrl);
                    onClose();
                  }}
                  className="h-9 rounded-md px-3 text-xs font-medium text-[#b5bac1] hover:bg-[#232428] hover:text-white"
                >
                  {t("modals.serverSetup.saveAddressOnly")}
                </button>
                <button
                  type="submit"
                  disabled={!roomName.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-50"
                >
                  {t("modals.serverSetup.createServer")}
                </button>
              </div>
            </div>
          )}

          <details className="rounded-lg border border-[#2c2e33]/70 bg-[#18191c]/70 px-3 py-2 text-[11px] text-[#949ba4]">
            <summary className="cursor-pointer font-medium text-[#b5bac1] hover:text-white">
              {t("modals.serverSetup.cliSummary")}
            </summary>
            <div className="mt-2.5 space-y-2">
              <p className="leading-relaxed">{t("modals.serverSetup.cliIntro")}</p>
              <pre className="select-text overflow-x-auto rounded bg-[#0e0f12] px-3 py-2 text-[#e5e7eb]"><code>{
                "cd server-worker\nnpm ci\nnpx wrangler login\nnpx wrangler deploy"
              }</code></pre>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={() => onOpenExternalUrl(APP_CONFIG.server.cloudflareDashUrl)}
                  className="inline-flex items-center gap-1 text-[#d7d8dd] hover:text-white"
                >
                  {t("modals.serverSetup.createAccountLink")} <ExternalLink aria-hidden="true" className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenExternalUrl(APP_CONFIG.server.wranglerDocsUrl)}
                  className="inline-flex items-center gap-1 text-[#d7d8dd] hover:text-white"
                >
                  {t("modals.serverSetup.wranglerDocsLink")} <ExternalLink aria-hidden="true" className="h-3 w-3" />
                </button>
              </div>
            </div>
          </details>
        </form>
      </DialogContent>
    </Dialog>
  );
}
