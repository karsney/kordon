import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n, type TranslationKey } from "../i18n";
import { parseSetupServerUrl, probeSetupServer } from "../lib/serverSetup";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface ServerSetupGuideModalProps {
  open: boolean;
  currentServerUrl: string;
  onClose: () => void;
  onSaveServerUrl: (url: string) => void;
  onCreateRoom: (name: string, serverUrl: string) => void;
  onOpenExternalUrl: (url: string) => void;
}

interface CfDeployResult { server_url: string; subdomain: string; updated: boolean; }
type SetupTab = "auto" | "manual";
type ProbeState = "idle" | "checking" | "invalid" | "unreachable" | "incompatible" | "ready";
type ProbeErrorState = Extract<ProbeState, "invalid" | "unreachable" | "incompatible">;
type ReadyState = { url: string; kind: "deployed" | "updated" | "verified" };

const isTauriEnv = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const CARD_CLASS = "space-y-2 rounded-lg border border-[#2c2e33] bg-[#18191c] p-3";
const TAB_BODY_CLASS = "mt-2.5 min-h-0 flex-1 space-y-2.5 overflow-y-auto text-xs text-[#b5bac1]";
const INPUT_CLASS =
  "h-9 rounded-md border border-[#2c2e33] bg-[#111214] px-3 text-[#f2f3f5] outline-none focus:border-kordon-red";
const RED_BTN_CLASS =
  "flex h-9 w-full items-center justify-center gap-2 rounded-md bg-kordon-red px-3 text-sm font-semibold text-white transition-colors hover:bg-[#a51919] disabled:opacity-50";

function mapDeployErrorKey(err: unknown): TranslationKey {
  const code = String(err ?? "").trim();
  if (code === "INVALID_TOKEN") return "modals.serverSetup.errors.invalidToken";
  if (code === "PERMISSION_DENIED") return "modals.serverSetup.errors.permissionDenied";
  if (code === "NO_ACCOUNT") return "modals.serverSetup.errors.noAccount";
  return "modals.serverSetup.errors.deployFailed";
}

export function ServerSetupGuideModal({
  open,
  currentServerUrl,
  onClose,
  onSaveServerUrl,
  onCreateRoom,
  onOpenExternalUrl,
}: ServerSetupGuideModalProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<SetupTab>("auto");
  const [apiToken, setApiToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployErrorKey, setDeployErrorKey] = useState<TranslationKey | null>(null);
  const [rawUrl, setRawUrl] = useState(currentServerUrl);
  const [probeState, setProbeState] = useState<ProbeState>("idle");
  const [readyState, setReadyState] = useState<ReadyState | null>(null);
  const [roomName, setRoomName] = useState("");
  const checking = useRef<AbortController | null>(null);
  const deployAttempt = useRef(0);
  const wasOpenRef = useRef(false);
  const initialUrlRef = useRef(currentServerUrl);
  initialUrlRef.current = currentServerUrl;

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setActiveTab("auto");
      setApiToken("");
      setShowToken(false);
      setDeploying(false);
      setDeployErrorKey(null);
      setRawUrl(initialUrlRef.current);
      setProbeState("idle");
      setReadyState(null);
      setRoomName("");
    } else if (!open && wasOpenRef.current) {
      checking.current?.abort();
      deployAttempt.current += 1;
      setApiToken("");
      setShowToken(false);
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => () => {
    checking.current?.abort();
    deployAttempt.current += 1;
  }, []);

  const probeError =
    probeState === "invalid" || probeState === "unreachable" || probeState === "incompatible"
      ? t(`modals.serverSetup.errors.${probeState as ProbeErrorState}`)
      : "";

  const handleAutoDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deploying) return;
    const token = apiToken.trim();
    if (!token) {
      setDeployErrorKey("modals.serverSetup.errors.invalidToken");
      return;
    }
    if (!isTauriEnv) {
      setDeployErrorKey("modals.serverSetup.errors.desktopOnly");
      return;
    }
    const attempt = ++deployAttempt.current;
    setDeploying(true);
    setDeployErrorKey(null);
    try {
      const result = await invoke<CfDeployResult>("deploy_cloudflare_worker", { apiToken: token });
      if (attempt !== deployAttempt.current) return;
      setApiToken("");
      setShowToken(false);
      const normalizedUrl = parseSetupServerUrl(result.server_url) || result.server_url;
      onSaveServerUrl(normalizedUrl);
      setRawUrl(normalizedUrl);
      setProbeState("ready");
      setReadyState({ url: normalizedUrl, kind: result.updated ? "updated" : "deployed" });
    } catch (err) {
      if (attempt === deployAttempt.current) setDeployErrorKey(mapDeployErrorKey(err));
    } finally {
      if (attempt === deployAttempt.current) setDeploying(false);
    }
  };

  const handleManualProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (probeState === "checking") return;
    const url = parseSetupServerUrl(rawUrl);
    if (!url) {
      setProbeState("invalid");
      setReadyState(null);
      return;
    }
    const controller = new AbortController();
    checking.current = controller;
    setProbeState("checking");
    const result = await probeSetupServer(url, { signal: controller.signal, timeoutMs: APP_CONFIG.server.setupProbeTimeoutMs });
    if (checking.current === controller && !controller.signal.aborted && result !== "cancelled") {
      checking.current = null;
      setProbeState(result);
      setReadyState(result === "ready" ? { url, kind: "verified" } : null);
    }
  };

  const handleCreateRoomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = roomName.trim();
    if (!readyState || !name) return;
    onCreateRoom(name, readyState.url);
    onClose();
  };

  const readyStatusMessage = readyState
    ? readyState.kind === "updated"
      ? t("modals.serverSetup.serverUpdatedStatus")
      : readyState.kind === "deployed"
        ? t("modals.serverSetup.serverDeployedStatus")
        : t("modals.serverSetup.verifiedStatus")
    : "";

  const renderStep3 = () =>
    readyState && (
      <form onSubmit={handleCreateRoomSubmit} className="kordon-setup-entrance space-y-3">
        <div role="status" className="space-y-1 rounded-lg border border-kordon-green/40 bg-kordon-green/10 p-3">
          <p className="text-xs font-semibold text-kordon-green">
            {readyStatusMessage}
          </p>
          <p className="break-all text-[11px] text-[#e5e7eb]">{readyState.url}</p>
        </div>

        <div className={CARD_CLASS}>
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-semibold text-[#949ba4]">3.</span>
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
            className={`w-full text-sm ${INPUT_CLASS}`}
          />
          <p className="leading-relaxed">
            {t("modals.serverSetup.copyInviteBefore")}
            <strong>{t("modals.serverSetup.copyInviteAction")}</strong>
            {t("modals.serverSetup.copyInviteAfter")}
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => { onSaveServerUrl(readyState.url); onClose(); }}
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
      </form>
    );

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { setApiToken(""); setShowToken(false); onClose(); } }}>
      <DialogContent className="kordon-setup-entrance flex h-[min(92dvh,640px)] w-[min(92vw,520px)] max-w-[520px] flex-col overflow-hidden p-4 sm:p-5">
        <DialogHeader className="mb-2.5 shrink-0 pr-8">
          <DialogTitle>{t("modals.serverSetup.title")}</DialogTitle>
          <DialogDescription>{t("modals.serverSetup.description")}</DialogDescription>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as SetupTab)} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="grid w-full shrink-0 grid-cols-2">
            <TabsTrigger value="auto">{t("modals.serverSetup.tabs.auto")}</TabsTrigger>
            <TabsTrigger value="manual">{t("modals.serverSetup.tabs.manual")}</TabsTrigger>
          </TabsList>

          <TabsContent value="auto" className={TAB_BODY_CLASS}>
            {!readyState ? (
              <>
                <div className={CARD_CLASS}>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-sm font-semibold text-[#949ba4]">1.</span>
                    <span className="text-sm font-semibold text-[#f2f3f5]">{t("modals.serverSetup.autoStep1Title")}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenExternalUrl(APP_CONFIG.server.cloudflareApiTokensUrl)}
                    className={`${RED_BTN_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300`}
                  >
                    {t("modals.serverSetup.getCloudflareToken")} <ExternalLink aria-hidden="true" className="h-4 w-4" />
                  </button>
                  <ol className="space-y-1 text-xs leading-snug text-[#b5bac1]">
                    <li>{t("modals.serverSetup.autoStep1Line1")}</li>
                    <li>{t("modals.serverSetup.autoStep1Line2")}</li>
                    <li>{t("modals.serverSetup.autoStep1Line3")}</li>
                  </ol>
                </div>

                <form onSubmit={handleAutoDeploy} className={CARD_CLASS}>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-sm font-semibold text-[#949ba4]">2.</span>
                    <label htmlFor="setup-cf-token" className="text-sm font-semibold text-[#f2f3f5]">
                      {t("modals.serverSetup.autoStep2Title")}
                    </label>
                  </div>
                  <div className="relative">
                    <input
                      id="setup-cf-token"
                      type={showToken ? "text" : "password"}
                      value={apiToken}
                      onChange={(e) => { setApiToken(e.target.value); if (deployErrorKey) setDeployErrorKey(null); }}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={deploying}
                      aria-invalid={Boolean(deployErrorKey)}
                      aria-describedby={deployErrorKey ? "setup-deploy-error" : undefined}
                      placeholder={t("modals.serverSetup.tokenPlaceholder")}
                      className={`w-full pr-10 text-xs disabled:opacity-60 ${INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      disabled={deploying}
                      aria-label={showToken ? t("modals.serverSetup.hideToken") : t("modals.serverSetup.showToken")}
                      aria-pressed={showToken}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#949ba4] transition-colors hover:text-[#f2f3f5] disabled:opacity-50"
                    >
                      {showToken ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#949ba4]">
                    {t("modals.serverSetup.tokenPrivacyHint")}
                  </p>
                  {deployErrorKey && <p id="setup-deploy-error" role="alert" className="text-xs text-red-300">{t(deployErrorKey)}</p>}
                  <button type="submit" disabled={deploying || !apiToken.trim()} className={RED_BTN_CLASS}>
                    {deploying && <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />}
                    {deploying ? t("modals.serverSetup.deployingServer") : t("modals.serverSetup.deployServerAuto")}
                  </button>
                  {deploying && (
                    <p role="status" className="text-[11px] leading-relaxed text-[#949ba4]">
                      {t("modals.serverSetup.deployingHint")}
                    </p>
                  )}
                </form>
              </>
            ) : (
              renderStep3()
            )}
          </TabsContent>

          <TabsContent value="manual" className={TAB_BODY_CLASS}>
            <form onSubmit={handleManualProbe} className={CARD_CLASS}>
              <label htmlFor="setup-server-address" className="block text-sm font-semibold text-[#f2f3f5]">
                {t("modals.serverSetup.manualTitle")}
              </label>
              <p className="leading-relaxed">{t("modals.serverSetup.manualHint", { domain: APP_CONFIG.server.workersDevHost })}</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  id="setup-server-address"
                  value={rawUrl}
                  onChange={(e) => { checking.current?.abort(); setRawUrl(e.target.value); setProbeState("idle"); setReadyState(null); }}
                  aria-invalid={Boolean(probeError)}
                  aria-describedby={probeError ? "setup-server-error" : undefined}
                  placeholder={APP_CONFIG.server.exampleHost}
                  className={`min-w-0 flex-1 text-xs ${INPUT_CLASS}`}
                />
                {!readyState && (
                  <button
                    type="submit"
                    disabled={probeState === "checking"}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#2b2d31] px-4 text-xs font-semibold text-[#f4f4f6] transition-colors hover:bg-[#35373e] disabled:opacity-50"
                  >
                    {probeState === "checking" && <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />}
                    {probeState === "checking" ? t("modals.serverSetup.testingConnection") : t("modals.serverSetup.testConnection")}
                  </button>
                )}
              </div>
              {probeError && <p id="setup-server-error" role="alert" className="text-xs text-red-300">{probeError}</p>}
            </form>

            {renderStep3()}

            <details className="rounded-lg border border-[#2c2e33]/70 bg-[#18191c]/70 px-3 py-2 text-[11px] text-[#949ba4]">
              <summary className="cursor-pointer font-medium text-[#b5bac1] hover:text-white">{t("modals.serverSetup.cliSummary")}</summary>
              <div className="mt-2.5 space-y-2">
                <p className="leading-relaxed">{t("modals.serverSetup.cliIntro")}</p>
                <pre className="select-text overflow-x-auto rounded bg-[#0e0f12] px-3 py-2 text-[#e5e7eb]"><code>{
                  "cd server-worker\nnpm ci\nnpx wrangler login\nnpx wrangler deploy"
                }</code></pre>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <button type="button" onClick={() => onOpenExternalUrl(APP_CONFIG.server.cloudflareDashUrl)} className="inline-flex items-center gap-1 text-[#d7d8dd] hover:text-white">
                    {t("modals.serverSetup.createAccountLink")} <ExternalLink aria-hidden="true" className="h-3 w-3" />
                  </button>
                  <button type="button" onClick={() => onOpenExternalUrl(APP_CONFIG.server.wranglerDocsUrl)} className="inline-flex items-center gap-1 text-[#d7d8dd] hover:text-white">
                    {t("modals.serverSetup.wranglerDocsLink")} <ExternalLink aria-hidden="true" className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </details>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
