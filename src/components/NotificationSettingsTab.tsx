import type { ReactNode } from "react";
import { useI18n } from "../i18n";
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
  const { t } = useI18n();
  const master = settings.soundEffects;
  const volumePct = Math.round((settings.soundVolume ?? 0.5) * 100);

  return (
    <div className="flex flex-col gap-6">
      <h2 className="pr-16 text-xl font-bold text-[#f2f3f5]">{t("settings.tabs.notifications")}</h2>

      <Section title={t("settings.notifications.visualSection")}>
        <Row label={t("settings.notifications.flashTaskbar")}>
          <Switch
            checked={settings.desktopAttention !== false}
            onCheckedChange={(v) => onPatch({ desktopAttention: v })}
          />
        </Row>
        <Row label={t("settings.notifications.unreadBadges")}>
          <Switch
            checked={settings.showUnreadBadges !== false}
            onCheckedChange={(v) => onPatch({ showUnreadBadges: v })}
          />
        </Row>
      </Section>

      <Section title={t("settings.notifications.soundsSection")}>
        <Row
          label={t("settings.notifications.soundEffects")}
          description={t("settings.notifications.soundEffectsDesc")}
        >
          <Switch
            checked={master}
            onCheckedChange={(v) => onPatch({ soundEffects: v })}
          />
        </Row>
        <Row label={t("settings.notifications.volume")} disabled={!master}>
          <div className="flex w-28 items-center gap-3 sm:w-44">
            <Slider
              min={0}
              max={100}
              step={5}
              disabled={!master}
              value={[volumePct]}
              onValueChange={([v]) => onPatch({ soundVolume: v / 100 })}
              aria-label={t("settings.notifications.volumeAria")}
            />
            <span className="w-9 shrink-0 text-right text-xs tabular-nums text-[#b5bac1]">
              {t("settings.notifications.percentValue", { value: volumePct })}
            </span>
          </div>
        </Row>
        <Row label={t("settings.notifications.messageSound")} disabled={!master}>
          <Switch
            disabled={!master}
            checked={!settings.muteNormalMessageSounds}
            onCheckedChange={(v) => onPatch({ muteNormalMessageSounds: !v })}
          />
        </Row>
        <Row label={t("settings.notifications.mentionSound")} disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.mentionSound !== false}
            onCheckedChange={(v) => onPatch({ mentionSound: v })}
          />
        </Row>
      </Section>

      <Section title={t("settings.notifications.voiceStreamSection")}>
        <Row label={t("settings.notifications.peerPresenceSound")} disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.peerPresenceSound !== false}
            onCheckedChange={(v) => onPatch({ peerPresenceSound: v })}
          />
        </Row>
        <Row label={t("settings.notifications.streamSound")} disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.streamSound !== false}
            onCheckedChange={(v) => onPatch({ streamSound: v })}
          />
        </Row>
        <Row label={t("settings.notifications.viewerSound")} disabled={!master}>
          <Switch
            disabled={!master}
            checked={settings.viewerSound === true}
            onCheckedChange={(v) => onPatch({ viewerSound: v })}
          />
        </Row>
      </Section>

      <Section title={t("settings.notifications.mentionsSection")}>
        <Row
          label={t("settings.notifications.suppressBroadcast")}
          description={t("settings.notifications.suppressBroadcastDesc")}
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
