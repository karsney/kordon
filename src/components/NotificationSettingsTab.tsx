import type { ReactNode } from "react";
import type { AppSettings } from "../types/protocol";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

interface NotificationSettingsTabProps {
  settings: AppSettings;
  onPatch: (partial: Partial<AppSettings>) => void;
}

function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-bold uppercase tracking-wider text-[#80848e]">
        {title}
      </h3>
      <div className="divide-y divide-[#2c2e33] rounded-xl border border-[#2c2e33] bg-[#232428]">
        {children}
      </div>
    </section>
  );
}

function Row({
  label,
  description,
  disabled,
  children,
}: {
  label: string;
  description?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex min-h-16 items-center justify-between gap-3 px-4 py-3 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-[#f2f3f5]">{label}</div>
        {description && (
          <div className="mt-0.5 text-xs leading-4 text-[#80848e]">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/**
 * Notification surface: delivery channels, sound groups and mention rules.
 * Own-action cues (mic, headphones, PTT, own stream) stay on by design, so they
 * are not exposed as switches.
 */
export function NotificationSettingsTab({
  settings,
  onPatch,
}: NotificationSettingsTabProps) {
  const master = settings.soundEffects;
  const volumePct = Math.round((settings.soundVolume ?? 0.5) * 100);

  return (
    <div className="flex flex-col gap-6">
      <h2 className="pr-16 text-xl font-bold text-[#f2f3f5]">Bildirimler</h2>

      <Section title="Görsel uyarılar">
        <Row label="Görev çubuğu yanıp sönsün">
          <Switch
            checked={settings.desktopAttention !== false}
            onCheckedChange={(v) => onPatch({ desktopAttention: v })}
          />
        </Row>
        <Row label="Okunmamış mesaj sayısı">
          <Switch
            checked={settings.showUnreadBadges !== false}
            onCheckedChange={(v) => onPatch({ showUnreadBadges: v })}
          />
        </Row>
      </Section>

      <Section title="Sesler">
        <Row
          label="Bildirim sesleri"
          description="Kendi işlem seslerin açık kalır."
        >
          <Switch
            checked={master}
            onCheckedChange={(v) => onPatch({ soundEffects: v })}
          />
        </Row>
        <Row label="Ses düzeyi" disabled={!master}>
          <div className="flex w-28 items-center gap-3 sm:w-44">
            <Slider
              min={0}
              max={100}
              step={5}
              disabled={!master}
              value={[volumePct]}
              onValueChange={([v]) => onPatch({ soundVolume: v / 100 })}
              aria-label="Bildirim ses düzeyi"
            />
            <span className="w-9 shrink-0 text-right text-xs tabular-nums text-[#b5bac1]">
              %{volumePct}
            </span>
          </div>
        </Row>
        <Row label="Mesaj sesi" disabled={!master}>
          <Switch
            disabled={!master}
            checked={!settings.muteNormalMessageSounds}
            onCheckedChange={(v) => onPatch({ muteNormalMessageSounds: !v })}
          />
        </Row>
        <Row label="Etiket sesi" disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.mentionSound !== false}
            onCheckedChange={(v) => onPatch({ mentionSound: v })}
          />
        </Row>
      </Section>

      <Section title="Ses kanalı ve yayın">
        <Row label="Kanala giriş ve çıkış" disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.peerPresenceSound !== false}
            onCheckedChange={(v) => onPatch({ peerPresenceSound: v })}
          />
        </Row>
        <Row label="Yayın başlangıcı ve bitişi" disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.streamSound !== false}
            onCheckedChange={(v) => onPatch({ streamSound: v })}
          />
        </Row>
        <Row label="Yayınıma izleyici girişi ve çıkışı" disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.viewerSound === true}
            onCheckedChange={(v) => onPatch({ viewerSound: v })}
          />
        </Row>
      </Section>

      <Section title="Etiketler">
        <Row
          label="@herkes uyarılarını kapat"
          description="Bu mesajlar normal mesaj olarak sayılır."
        >
          <Switch
            checked={settings.suppressBroadcastMention === true}
            onCheckedChange={(v) => onPatch({ suppressBroadcastMention: v })}
          />
        </Row>
      </Section>
    </div>
  );
}
