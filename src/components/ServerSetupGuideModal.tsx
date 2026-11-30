import { useEffect, useState } from "react";
import { CheckCircle2, Cloud, ExternalLink, Server } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { normalizeServerUrl } from "../lib/inviteCode";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";

interface ServerSetupGuideModalProps {
  open: boolean;
  currentServerUrl: string;
  onClose: () => void;
  onSaveServerUrl: (url: string) => void;
  onOpenExternalUrl: (url: string) => void;
}

/** Guided zero-cost Cloudflare Workers Free (BYOS) setup dialog for room hosts. */
export function ServerSetupGuideModal({
  open,
  currentServerUrl,
  onClose,
  onSaveServerUrl,
  onOpenExternalUrl,
}: ServerSetupGuideModalProps) {
  const [rawUrl, setRawUrl] = useState(currentServerUrl);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setRawUrl(currentServerUrl);
      setError("");
    }
  }, [open, currentServerUrl]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeServerUrl(rawUrl);
    if (!normalized) {
      setError(`Geçerli bir sunucu adresi girin (örn. ${APP_CONFIG.server.exampleHost}).`);
      return;
    }
    onSaveServerUrl(normalized);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-kordon-red" />
            Kendi Sunucunu Kur (Ücretsiz — 2 Dakika)
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 text-xs text-[#b5bac1]">
          <p className="leading-relaxed text-[#dbdee1]">
            Kordon sunucusuz ve açık kaynak çalışır. Arkadaşlarınla kendi özel odalarını
            barındırmak için <strong className="text-white">Cloudflare Workers Free</strong> (0 TL,
            kredi kartı gerekmez) üzerine tek komutla kendi sunucunu kurabilirsin:
          </p>

          <div className="space-y-2.5 rounded-lg border border-[#2c2e33] bg-[#16171b] p-3.5">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-kordon-green" />
              <div>
                <div className="font-semibold text-[#f4f4f6]">1. Ücretsiz Cloudflare hesabı aç</div>
                <button
                  type="button"
                  onClick={() => onOpenExternalUrl(APP_CONFIG.server.cloudflareDashUrl)}
                  className="mt-0.5 inline-flex items-center gap-1 text-kordon-red hover:underline"
                >
                  dash.cloudflare.com <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-kordon-green" />
              <div>
                <div className="font-semibold text-[#f4f4f6]">2. Sunucu Worker&apos;ını dağıt</div>
                <code className="mt-1 block rounded bg-[#0e0f12] px-2 py-1 font-mono text-[11px] text-[#e5e7eb] select-all">
                  cd server-worker &amp;&amp; npx wrangler deploy
                </code>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <Server className="mt-0.5 h-4 w-4 shrink-0 text-kordon-red" />
              <div className="flex-1">
                <div className="font-semibold text-[#f4f4f6]">3. Çıkan adresi aşağıya yapıştır</div>
                <span className="text-[11px] text-[#80848e]">
                  Ardından oluşturduğun oda davet linkini (<code className="text-[#dbdee1]">kordon://...</code>)
                  arkadaşlarına atman yeterli — hiçbir ayar yapmaları gerekmez.
                </span>
              </div>
            </div>
          </div>

          <form onSubmit={handleSave} className="flex flex-col gap-3 pt-1">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#b5bac1]">
                Sunucu adresi
              </label>
              <input
                type="text"
                value={rawUrl}
                onChange={(e) => {
                  setRawUrl(e.target.value);
                  setError("");
                }}
                placeholder={APP_CONFIG.server.exampleHost}
                autoFocus
                className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 font-mono text-xs text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
              {error && <div className="mt-1 text-[11px] text-kordon-red">{error}</div>}
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => onOpenExternalUrl(APP_CONFIG.server.wranglerDocsUrl)}
                className="inline-flex items-center gap-1 text-[11px] text-[#80848e] hover:text-[#f2f3f5]"
              >
                Wrangler Docs <ExternalLink className="h-3 w-3" />
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 rounded-md px-3 text-xs font-medium text-[#b5bac1] hover:bg-[#232428] hover:text-white"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  className="h-9 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
                >
                  Sunucuyu Bağla
                </button>
              </div>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
