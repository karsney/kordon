import { useEffect, useRef, useState } from "react";
import { CircleCheck, Cloud, ExternalLink, LoaderCircle } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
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

const errors = {
  invalid: "Geçerli bir sunucu adresi gir.",
  unreachable: "Sunucuya ulaşılamadı. Dağıtımın tamamlandığını ve adresi kontrol et.",
  incompatible: "Bu adres Kordon sunucusu olarak yanıt vermedi.",
};

const cloudflareDeployUrl = buildCloudflareDeployUrl(APP_CONFIG.server.cloudflareRepository);

export function ServerSetupGuideModal({
  open,
  currentServerUrl,
  onClose,
  onSaveServerUrl,
  onCreateRoom,
  onOpenExternalUrl,
}: ServerSetupGuideModalProps) {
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
  const error = state in errors ? errors[state as keyof typeof errors] : "";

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
            Kendi Sunucunu Kur
          </DialogTitle>
          <DialogDescription>Sunucu senin Cloudflare hesabında çalışır.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 text-xs text-[#b5bac1]">
          {cloudflareDeployUrl && (
            <div className="space-y-2 rounded-lg border border-[#2c2e33] bg-[#18191c] p-3.5">
              <button
                type="button"
                onClick={() => onOpenExternalUrl(cloudflareDeployUrl)}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-kordon-red px-3 text-sm font-semibold text-white hover:bg-[#a51919] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300"
              >
                Cloudflare&apos;da Kur <ExternalLink aria-hidden="true" className="h-4 w-4" />
              </button>
              <p className="leading-relaxed">Tarayıcıda hesabını seç, kurulumu onayla ve Cloudflare’ın verdiği adresi aşağıya yapıştır.</p>
            </div>
          )}
          <details className="rounded-lg border border-[#2c2e33] bg-[#18191c] p-3">
            <summary className="cursor-pointer font-medium text-[#d7d8dd] hover:text-white">Komutla kur</summary>
            <div className="mt-3 space-y-2">
              <p className="leading-relaxed">Node.js kur, Kordon kaynak kodunu indir ve proje klasöründe terminal aç.</p>
              <pre className="select-text overflow-x-auto rounded bg-[#0e0f12] px-3 py-2 text-[#e5e7eb]"><code>{
                "cd server-worker\nnpm ci\nnpx wrangler login\nnpx wrangler deploy"
              }</code></pre>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={() => onOpenExternalUrl(APP_CONFIG.server.cloudflareDashUrl)}
                  className="inline-flex items-center gap-1 text-[#d7d8dd] hover:text-white"
                >
                  Cloudflare hesabı aç <ExternalLink aria-hidden="true" className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenExternalUrl(APP_CONFIG.server.wranglerDocsUrl)}
                  className="inline-flex items-center gap-1 text-[#d7d8dd] hover:text-white"
                >
                  Wrangler yardımı <ExternalLink aria-hidden="true" className="h-3 w-3" />
                </button>
              </div>
            </div>
          </details>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3 pt-1">
            <div>
              <label htmlFor="setup-server-address" className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#b5bac1]">
                Sunucu adresi
              </label>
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
                className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 font-mono text-xs text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
              {error && <p id="setup-server-error" role="alert" className="mt-1 text-xs text-red-300">{error}</p>}
            </div>

            {verifiedUrl && (
              <div className="kordon-setup-entrance space-y-2.5">
                <p role="status" className="flex items-center gap-1.5 font-medium text-kordon-green">
                  <CircleCheck aria-hidden="true" className="h-4 w-4" />
                  Bağlantı doğrulandı.
                </p>
                <label htmlFor="setup-server-name" className="block font-semibold text-[#b5bac1]">Sunucu adı</label>
                <input
                  id="setup-server-name"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  maxLength={32}
                  className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-sm text-[#f2f3f5] outline-none focus:border-kordon-red"
                />
                <p>Odayı açtıktan sonra sunucu menüsünde <strong>Daveti Kopyala</strong>’yı seç ve arkadaşlarına gönder.</p>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              {verifiedUrl && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveServerUrl(verifiedUrl);
                    onClose();
                  }}
                  className="h-9 rounded-md px-3 text-xs font-medium text-[#b5bac1] hover:bg-[#232428] hover:text-white"
                >
                  Yalnızca adresi kaydet
                </button>
              )}
              <button
                type="submit"
                disabled={state === "checking" || Boolean(verifiedUrl && !roomName.trim())}
                className={`inline-flex h-9 items-center gap-1.5 rounded-md px-4 text-xs font-semibold hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-50 ${
                  cloudflareDeployUrl && !verifiedUrl ? "bg-[#303139] text-[#f4f4f6]" : "bg-kordon-red text-white"
                }`}
              >
                {state === "checking" && <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />}
                {verifiedUrl ? "Sunucu Oluştur" : state === "checking" ? "Bağlantı deneniyor…" : "Bağlantıyı Test Et"}
              </button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
