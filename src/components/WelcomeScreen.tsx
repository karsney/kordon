import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Cloud, LoaderCircle, LogIn, Plus, Upload, UserCheck } from "lucide-react";
import { SUPPORTED_LOCALES, useI18n } from "../i18n";
import { AVATAR_COLORS } from "../lib/storage";
import { parseInviteInput } from "../lib/inviteCode";
import { parseProfileBackup, type ProfileBackup } from "../lib/profileBackup";
import type { PendingRejoinState } from "../lib/sessionMessageHandlers";
import type { UserProfile } from "../types/protocol";
import { KordonLogo } from "./KordonLogo";

interface PendingRejoinCardProps {
  pendingRejoin: PendingRejoinState;
  onCancel?: () => void;
}

/** Clean waiting card shown while awaiting owner or admin approval to rejoin a server. */
export function PendingRejoinCard({ pendingRejoin, onCancel }: PendingRejoinCardProps) {
  const { t } = useI18n();
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-xl border border-[#2c2e33] bg-[#232428] p-7 text-center shadow-2xl">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-kordon-red/15 text-kordon-red">
        <UserCheck aria-hidden="true" className="h-5 w-5" />
      </div>
      <h2 className="text-base font-bold text-[#f2f3f5]">
        {t("modals.rejoin.pendingTitle")}
      </h2>
      <p className="text-xs leading-relaxed text-[#a1a4af]">
        {t("modals.rejoin.pendingDescription", { roomName: pendingRejoin.roomName })}
      </p>
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="mt-1 h-9 rounded-md bg-[#2b2d31] px-4 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373e]"
        >
          {t("modals.rejoin.cancel")}
        </button>
      )}
    </div>
  );
}

interface WelcomeScreenProps {
  profile: UserProfile | null;
  serverUrl: string;
  connecting?: boolean;
  pendingRejoin?: PendingRejoinState | null;
  onCancelPendingRejoin?: () => void;
  onSaveProfile: (nickname: string, avatarColor: string) => void;
  onCreateRoom: (roomName: string) => void;
  onJoinByCode: (inviteCode: string, pin?: string) => void;
  onOpenServerGuide: () => void;
  onRestoreBackup: (backup: ProfileBackup) => void;
}

export function WelcomeScreen({
  profile,
  serverUrl,
  connecting = false,
  pendingRejoin = null,
  onCancelPendingRejoin,
  onSaveProfile,
  onCreateRoom,
  onJoinByCode,
  onOpenServerGuide,
  onRestoreBackup,
}: WelcomeScreenProps) {
  const { locale, setLanguage, t } = useI18n();
  const [nickname, setNickname] = useState(profile?.nickname || "");
  const [avatarColor, setAvatarColor] = useState(
    profile?.avatarColor || AVATAR_COLORS[0]
  );
  const [mode, setMode] = useState<"choose" | "create" | "join">("choose");
  const [roomName, setRoomName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [pin, setPin] = useState("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const parsedInvite = parseInviteInput(inviteCode);

  useEffect(() => {
    if (profile) {
      setNickname(profile.nickname);
      setAvatarColor(profile.avatarColor);
    }
  }, [profile]);

  const restoreBackupSection = (
    <div className="mt-4 border-t border-[#2c2e33] pt-3 text-center">
      <button
        type="button"
        onClick={() => backupFileRef.current?.click()}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#80848e] transition-colors hover:text-[#f2f3f5]"
      >
        <Upload className="h-3.5 w-3.5" />
        {t("common.welcome.restoreBackup")}
      </button>
      {restoreError && (
        <p role="alert" className="mt-2 text-xs text-kordon-red">
          {restoreError}
        </p>
      )}
    </div>
  );

  const backupFileInput = (
    <input
      ref={backupFileRef}
      type="file"
      accept=".kordon,.json"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setRestoreError(null);
        void file
          .text()
          .then((text) => {
            const parsed = parseProfileBackup(text);
            if (!parsed.ok) {
              setRestoreError(t(`settings.profile.backupErrors.${parsed.error}`));
              return;
            }
            onRestoreBackup(parsed.backup);
            toast.success(t("settings.profile.importSuccess"));
          })
          .catch(() => {
            setRestoreError(t("settings.profile.backupErrors.READ_FAILED"));
          });
      }}
    />
  );

  const languageToggle = (
    <div
      role="group"
      aria-label={t("settings.app.languageLabel")}
      className="absolute top-4 right-4 inline-flex items-center rounded-lg border border-[#2c2e33] bg-[#18191c] p-0.5 text-xs font-semibold shadow-sm"
    >
      {SUPPORTED_LOCALES.map((entry) => {
        const active = locale === entry.code;
        return (
          <button
            key={entry.code}
            type="button"
            onClick={() => setLanguage(entry.code)}
            aria-pressed={active}
            title={entry.nativeLabel}
            className={`rounded-md px-2.5 py-1 uppercase transition-colors ${
              active
                ? "bg-kordon-red text-white"
                : "text-[#80848e] hover:text-[#f2f3f5]"
            }`}
          >
            {entry.shortCode}
          </button>
        );
      })}
    </div>
  );

  if (!profile) {
    return (
      <div className="relative flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
        {backupFileInput}
        {languageToggle}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (nickname.trim().length < 2) return;
            onSaveProfile(nickname.trim(), avatarColor);
          }}
          className="w-full max-w-sm rounded-xl border border-[#2c2e33] bg-[#232428] p-6 shadow-2xl"
        >
          <div className="mb-5 flex flex-col items-center gap-3">
            <div
              className="flex h-16 w-16 items-center justify-center rounded-full text-2xl font-bold text-white shadow-lg"
              style={{ backgroundColor: avatarColor }}
            >
              {(nickname.trim()[0] || "K").toLocaleUpperCase(locale)}
            </div>
            <h1 className="text-xl font-bold text-[#f2f3f5]">
              {t("common.welcome.createProfileTitle")}
            </h1>
          </div>

          <div className="mb-4 flex justify-center gap-2">
            {AVATAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setAvatarColor(color)}
                className={`h-6 w-6 rounded-full transition-transform ${
                  avatarColor === color
                    ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#232428]"
                    : "opacity-80 hover:opacity-100"
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>

          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
            {t("common.welcome.nicknameLabel")}
          </label>
          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={t("common.welcome.nicknamePlaceholder")}
            maxLength={24}
            autoFocus
            required
            className="mb-5 h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-sm text-[#f2f3f5] outline-none focus:border-kordon-red"
          />

          <button
            type="submit"
            disabled={nickname.trim().length < 2}
            className="h-10 w-full rounded-md bg-kordon-red text-sm font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
          >
            {t("common.actions.continue")}
          </button>

          {restoreBackupSection}
        </form>
      </div>
    );
  }

  if (pendingRejoin) {
    return (
      <div className="relative flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
        {languageToggle}
        <PendingRejoinCard pendingRejoin={pendingRejoin} onCancel={onCancelPendingRejoin} />
      </div>
    );
  }

  if (connecting) {
    return (
      <div className="relative flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
        {languageToggle}
        <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-xl border border-[#2c2e33] bg-[#232428] p-8 text-center shadow-2xl">
          <LoaderCircle aria-hidden="true" className="h-6 w-6 animate-spin text-kordon-red" />
          <p className="text-sm font-medium text-[#f2f3f5]">
            {t("common.welcome.connectingServer")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
      {backupFileInput}
      {languageToggle}
      <div className="w-[min(92vw,520px)] max-w-[520px] rounded-xl border border-[#2c2e33] bg-[#232428] p-6 shadow-2xl">
        {mode === "choose" && (
          <div className="flex flex-col gap-3">
            <div className="mb-1 flex flex-col items-center gap-2.5">
              <KordonLogo className="h-11 w-11" />
              <h2 className="text-center text-lg font-bold text-[#f2f3f5]">
                {t("common.welcome.greeting", { name: profile.nickname })}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => setMode("join")}
              className="flex items-center justify-between rounded-lg border border-[#2c2e33] bg-[#2b2d31] px-4 py-3.5 text-left transition-colors hover:border-kordon-green hover:bg-[#313338]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-kordon-green/20 text-kordon-green">
                  <LogIn className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#f2f3f5]">
                    {t("common.welcome.joinWithInviteTitle")}
                  </div>
                  <div className="text-xs text-[#a1a4af]">
                    {t("common.welcome.joinWithInviteDesc")}
                  </div>
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => (serverUrl ? setMode("create") : onOpenServerGuide())}
              className="flex items-center justify-between rounded-lg border border-[#2c2e33] bg-[#2b2d31] px-4 py-3.5 text-left transition-colors hover:border-kordon-red hover:bg-[#313338]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-kordon-red/20 text-kordon-red">
                  <Plus className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#f2f3f5]">
                    {serverUrl
                      ? t("common.welcome.createServerTitle")
                      : t("common.welcome.setupServerTitle")}
                  </div>
                  <div className="text-xs text-[#a1a4af]">
                    {serverUrl
                      ? t("common.welcome.createServerDesc")
                      : t("common.welcome.setupServerDesc")}
                  </div>
                </div>
              </div>
            </button>

            {serverUrl && (
              <button
                type="button"
                onClick={onOpenServerGuide}
                className="mt-1 flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#2c2e33] px-3 py-2 text-xs font-medium text-[#b5bac1] transition-colors hover:border-kordon-red/60 hover:text-white"
              >
                <Cloud className="h-3.5 w-3.5 text-kordon-red" />
                {t("common.welcome.changeServerUrl")}
              </button>
            )}

            {restoreBackupSection}
          </div>
        )}

        {mode === "create" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!roomName.trim()) return;
              onCreateRoom(roomName.trim());
            }}
            className="flex flex-col gap-4"
          >
            <h2 className="text-lg font-bold text-[#f2f3f5]">
              {t("common.welcome.createServerTitle")}
            </h2>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                {t("common.welcome.serverNameLabel")}
              </label>
              <input
                type="text"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={t("common.welcome.serverNamePlaceholder")}
                maxLength={32}
                autoFocus
                required
                className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-sm text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMode("choose")}
                className="rounded-md px-4 py-2 text-sm text-[#b5bac1] hover:text-[#f2f3f5]"
              >
                {t("common.actions.back")}
              </button>
              <button
                type="submit"
                disabled={!roomName.trim()}
                className="rounded-md bg-kordon-red px-5 py-2 text-sm font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
              >
                {t("common.actions.create")}
              </button>
            </div>
          </form>
        )}

        {mode === "join" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!parsedInvite) return;
              onJoinByCode(inviteCode, pin);
            }}
            className="flex flex-col gap-3.5"
          >
            <h2 className="text-lg font-bold text-[#f2f3f5]">
              {t("common.welcome.joinServerTitle")}
            </h2>
            <div>
              <label
                htmlFor="welcome-invite"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]"
              >
                {t("common.welcome.inviteCodeLabel")}
              </label>
              <input
                id="welcome-invite"
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder={t("common.welcome.inviteLinkPlaceholder")}
                spellCheck={false}
                maxLength={180}
                autoFocus
                required
                className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#111214] px-3 text-xs text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#80848e]">
                {t("common.welcome.inviteHintFirstJoin")}
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                {t("common.welcome.serverPinLabel")}
              </label>
              <input
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder={t("common.welcome.serverPinPlaceholder")}
                maxLength={12}
                className="h-9 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-xs tabular-nums text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMode("choose")}
                className="rounded-md px-4 py-2 text-sm text-[#b5bac1] hover:text-[#f2f3f5]"
              >
                {t("common.actions.back")}
              </button>
              <button
                type="submit"
                disabled={!parsedInvite}
                className="rounded-md bg-kordon-green px-5 py-2 text-sm font-semibold text-[#111214] hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
              >
                {t("common.actions.join")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
