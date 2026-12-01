import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Crown, ImagePlus, KeyRound, RefreshCw } from "lucide-react";
import { APP_CONFIG } from "../config/appConfig";
import { formatShareableInvite } from "../lib/inviteCode";
import { NEW_PIN_LENGTH, isValidNewPin } from "../lib/pin";
import { useI18n, type TranslationKey } from "../i18n";
import type { PeerState, RoleId, RoomSnapshot } from "../types/protocol";
import { RoleBadgeIcon } from "./RoleBadgeIcon";
import { UserAvatar } from "./UserAvatar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { ConfirmActions } from "./ui/confirm-actions";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface ServerSettingsModalProps {
  open: boolean;
  room: RoomSnapshot;
  activeServerUrl: string;
  you: PeerState | null;
  onClose: () => void;
  onUpdateName: (name: string) => void;
  onOpenIconModal: () => void;
  onUpdatePin: (pin: string | null) => void;
  onRotateInvite: () => void;
  onSetMemberRole: (targetClientId: string, role: "admin" | "member") => void;
  onTransferOwnership: (targetClientId: string) => void;
}

const TAB_BODY = "mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pr-1";
const PIN_INPUT_CLASS =
  "h-9 min-w-0 flex-1 rounded-md border border-[#282934] bg-[#1a1b22] px-3 text-sm tabular-nums text-[#f4f4f6] outline-none focus:border-kordon-red";

/** Unified server settings modal for name, icon, PIN lock, guarded invite rotation, and member roles. */
export function ServerSettingsModal({
  open, room, activeServerUrl, you, onClose, onUpdateName, onOpenIconModal,
  onUpdatePin, onRotateInvite, onSetMemberRole, onTransferOwnership,
}: ServerSettingsModalProps) {
  const { locale, t } = useI18n();
  const [nameInput, setNameInput] = useState(room.name);
  const [pinInput, setPinInput] = useState("");
  const [rotateStep, setRotateStep] = useState<0 | 1>(0);
  const [savedNoteKey, setSavedNoteKey] = useState<TranslationKey | null>(null);
  const [transferTarget, setTransferTarget] = useState<{ clientId: string; nickname: string } | null>(null);

  useEffect(() => {
    if (open) {
      setNameInput(room.name);
      setPinInput("");
      setRotateStep(0);
      setSavedNoteKey(null);
      setTransferTarget(null);
    }
  }, [open, room.name]);

  const isOwner = Boolean(you && you.clientId === room.ownerId);
  const pinValid = isValidNewPin(pinInput);
  const copyInvite = async () => {
    try {
      const shareText = formatShareableInvite(activeServerUrl, APP_CONFIG.server.defaultUrl, room.inviteCode);
      await navigator.clipboard.writeText(shareText);
      toast.success(t("voice.sidebar.inviteCopied"));
    } catch {
      toast.error(t("voice.sidebar.copyInviteError"));
    }
  };
  const combinedMembers = [
    ...room.peers.map((p) => ({
      clientId: p.clientId, nickname: p.nickname, avatarColor: p.avatarColor, avatarUrl: p.avatarUrl,
      role: (p.role ?? (p.isOwner ? "owner" : "member")) as RoleId, online: p.presenceStatus !== "invisible",
    })),
    ...(room.members || [])
      .filter((m) => !room.peers.some((p) => p.clientId === m.clientId))
      .map((m) => ({
        clientId: m.clientId, nickname: m.nickname, avatarColor: m.avatarColor, avatarUrl: m.avatarUrl,
        role: (m.role ?? (m.isOwner ? "owner" : "member")) as RoleId, online: false,
      })),
  ].sort((a, b) => a.nickname.localeCompare(b.nickname, locale));

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="flex h-[min(88vh,560px)] w-[min(92vw,540px)] max-w-[540px] flex-col overflow-hidden">
        <DialogHeader className="mb-3 shrink-0 pr-8">
          <DialogTitle>{t("modals.serverSettings.title")}</DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="general" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="grid w-full shrink-0 grid-cols-3">
            <TabsTrigger value="general">{t("modals.serverSettings.tabs.general")}</TabsTrigger>
            <TabsTrigger value="security">{t("modals.serverSettings.tabs.security")}</TabsTrigger>
            <TabsTrigger value="roles">
              {t("modals.serverSettings.tabs.roles", { count: combinedMembers.length })}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="general" className={TAB_BODY}>
            <div className="flex items-center gap-4 rounded-xl border border-[#282934] bg-[#121217] p-3.5">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-kordon-red text-lg font-bold text-white">
                {room.iconUrl ? (
                  <img src={room.iconUrl} alt={room.name} className="h-full w-full object-cover" />
                ) : (
                  room.name.slice(0, 2).toLocaleUpperCase(locale)
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#f4f4f6]">{room.name}</div>
                <div className="text-xs text-[#828694]">{t("modals.serverSettings.iconHint")}</div>
              </div>
              <button
                type="button"
                onClick={() => { onClose(); onOpenIconModal(); }}
                className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#23242e] px-3 py-2 text-xs font-semibold text-[#f4f4f6] hover:bg-[#2f313e]"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                {t("modals.serverSettings.changeIcon")}
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!nameInput.trim()) return;
                onUpdateName(nameInput.trim());
                setSavedNoteKey("modals.serverSettings.nameUpdated");
                toast.success(t("modals.serverSettings.nameUpdated"));
              }}
              className="space-y-2"
            >
              <label className="block text-xs font-semibold text-[#b2b5be]">
                {t("modals.serverSettings.serverNameLabel")}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  maxLength={32}
                  required
                  className="h-10 min-w-0 flex-1 rounded-md border border-[#282934] bg-[#121217] px-3 text-sm text-[#f4f4f6] outline-none focus:border-kordon-red"
                />
                <button
                  type="submit"
                  disabled={!nameInput.trim() || nameInput.trim() === room.name}
                  className="h-10 shrink-0 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
                >
                  {t("common.actions.save")}
                </button>
              </div>
            </form>
          </TabsContent>

          <TabsContent value="security" className={TAB_BODY}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!pinValid) return;
                onUpdatePin(pinInput);
                setPinInput("");
                setSavedNoteKey("modals.serverSettings.pinUpdated");
                toast.success(t("modals.serverSettings.pinUpdated"));
              }}
              className="space-y-2.5 rounded-xl border border-[#282934] bg-[#121217] p-3.5"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f6]">
                <KeyRound className="h-4 w-4 text-kordon-red" />
                <span>
                  {t("modals.serverSettings.pinTitle")}{" "}
                  <span className="text-xs font-normal text-[#828694]">
                    · {room.hasPin ? t("modals.serverSettings.pinEnabled") : t("modals.serverSettings.pinDisabled")}
                  </span>
                </span>
              </div>
              <p className="text-xs text-[#828694]">{t("modals.serverSettings.pinHint")}</p>
              <div className="flex gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={NEW_PIN_LENGTH}
                  autoComplete="off"
                  value={pinInput}
                  onChange={(e) =>
                    setPinInput(e.target.value.replace(/[^0-9]/g, "").slice(0, NEW_PIN_LENGTH))
                  }
                  placeholder={t("modals.serverSettings.pinPlaceholder")}
                  aria-label={t("modals.serverSettings.pinAriaLabel")}
                  className={PIN_INPUT_CLASS}
                />
                <button
                  type="submit"
                  disabled={!pinValid}
                  className="h-9 shrink-0 rounded-md bg-kordon-red px-3.5 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
                >
                  {t("modals.serverSettings.savePin")}
                </button>
                {room.hasPin && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdatePin(null);
                      setSavedNoteKey("modals.serverSettings.pinRemoved");
                      toast.success(t("modals.serverSettings.pinRemoved"));
                    }}
                    className="h-9 shrink-0 rounded-md bg-[#23242e] px-3 text-xs font-medium text-kordon-red hover:bg-kordon-red/15"
                  >
                    {t("modals.serverSettings.removePin")}
                  </button>
                )}
              </div>
              {pinInput.length > 0 && !pinValid && (
                <p className="text-[11px] text-[#f0b232]">{t("modals.serverSettings.pinInvalid")}</p>
              )}
            </form>

            <div className="space-y-2.5 rounded-xl border border-[#282934] bg-[#121217] p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#f4f4f6]">
                    {t("modals.serverSettings.inviteCodeTitle")}
                  </div>
                  <div className="truncate text-xs text-[#828694]">{room.inviteCode}</div>
                </div>
                {rotateStep === 0 && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void copyInvite()}
                      className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#23242e] px-3 py-2 text-xs font-semibold text-[#f4f4f6] hover:bg-[#2f313e]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {t("common.actions.copy")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotateStep(1)}
                      className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#23242e] px-3 py-2 text-xs font-semibold text-[#f4f4f6] hover:bg-[#2f313e]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t("modals.serverSettings.rotateInvite")}
                    </button>
                  </div>
                )}
              </div>

              {rotateStep === 1 && (
                <div className="shrink-0 rounded-lg border border-kordon-red/60 bg-kordon-red/10 p-3 text-left text-xs text-[#f4f4f6]">
                  <p className="leading-relaxed">{t("modals.serverSettings.rotateInviteWarning")}</p>
                  <ConfirmActions
                    className="mt-3"
                    cancelLabel={t("common.actions.cancel")}
                    confirmLabel={t("modals.serverSettings.rotateInvite")}
                    onCancel={() => setRotateStep(0)}
                    onConfirm={() => {
                      onRotateInvite();
                      setRotateStep(0);
                      setSavedNoteKey("modals.serverSettings.inviteRotated");
                      toast.success(t("modals.serverSettings.inviteRotated"));
                    }}
                  />
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="roles" className="mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {combinedMembers.map((m) => (
              <div
                key={m.clientId}
                className="flex items-center justify-between rounded-lg border border-[#282934] bg-[#121217] px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <UserAvatar nickname={m.nickname} avatarColor={m.avatarColor} avatarUrl={m.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-[#f4f4f6]">{m.nickname}</span>
                      {(m.role === "owner" || m.role === "admin") && <RoleBadgeIcon role={m.role} />}
                    </div>
                    <div className="text-[11px] text-[#828694]">
                      {t(`modals.serverSettings.roles.${m.role}`)} •{" "}
                      {m.online ? t("modals.serverSettings.online") : t("modals.serverSettings.offline")}
                    </div>
                  </div>
                </div>

                {isOwner && m.role !== "owner" && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSetMemberRole(m.clientId, m.role === "admin" ? "member" : "admin")}
                      className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        m.role === "admin"
                          ? "bg-kordon-red/20 text-[#f4f4f6] hover:bg-kordon-red/35"
                          : "bg-[#23242e] text-[#b2b5be] hover:bg-[#2f313e] hover:text-white"
                      }`}
                    >
                      {m.role === "admin"
                        ? t("modals.serverSettings.removeAdmin")
                        : t("modals.serverSettings.makeAdmin")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferTarget({ clientId: m.clientId, nickname: m.nickname })}
                      className="shrink-0 rounded-md border border-[#32343f] bg-[#1a1b22] px-2.5 py-1 text-xs font-medium text-[#b2b5be] transition-colors hover:border-kordon-red/60 hover:text-white"
                    >
                      {t("modals.serverSettings.transferOwnership")}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </TabsContent>
        </Tabs>

        <div className="mt-3 h-4 shrink-0 text-xs font-medium text-kordon-green">
          {savedNoteKey ? t(savedNoteKey) : ""}
        </div>
      </DialogContent>

      <Dialog open={transferTarget !== null} onOpenChange={(v) => { if (!v) setTransferTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[16px]">
              <Crown className="h-[18px] w-[18px] shrink-0 text-[#f0b232]" />
              {t("modals.serverSettings.transferConfirmTitle")}
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">
              {transferTarget
                ? t("modals.serverSettings.transferConfirmDescription", { nickname: transferTarget.nickname })
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              onClick={() => setTransferTarget(null)}
              autoFocus
              className="h-9 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#35373e]"
            >
              {t("common.actions.cancel")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!transferTarget) return;
                onTransferOwnership(transferTarget.clientId);
                toast.success(t("modals.serverSettings.ownershipTransferred"));
                setTransferTarget(null);
                onClose();
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25"
            >
              {t("modals.serverSettings.transferConfirmAction")}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
