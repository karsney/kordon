import { useEffect, useState } from "react";
import { Crown, ImagePlus, KeyRound, RefreshCw, Shield } from "lucide-react";
import { NEW_PIN_LENGTH, isValidNewPin } from "../lib/pin";
import type { PeerState, RoleId, RoomSnapshot } from "../types/protocol";
import { UserAvatar } from "./UserAvatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { ConfirmActions } from "./ui/confirm-actions";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface ServerSettingsModalProps {
  open: boolean;
  room: RoomSnapshot;
  you: PeerState | null;
  onClose: () => void;
  onUpdateName: (name: string) => void;
  onOpenIconModal: () => void;
  onUpdatePin: (pin: string | null) => void;
  onRotateInvite: () => void;
  onSetMemberRole: (targetClientId: string, role: "admin" | "member") => void;
}

const ROLE_LABELS: Record<RoleId, string> = {
  owner: "Sahip",
  admin: "Yönetici",
  member: "Üye",
};

const TAB_BODY = "mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pr-1";
const PIN_INPUT_CLASS =
  "h-9 min-w-0 flex-1 rounded-md border border-[#282934] bg-[#1a1b22] px-3 text-sm tabular-nums text-[#f4f4f6] outline-none focus:border-kordon-red";

/** Unified server settings modal for name, icon, PIN lock, guarded invite rotation, and member roles. */
export function ServerSettingsModal({
  open, room, you, onClose, onUpdateName, onOpenIconModal,
  onUpdatePin, onRotateInvite, onSetMemberRole,
}: ServerSettingsModalProps) {
  const [nameInput, setNameInput] = useState(room.name);
  const [pinInput, setPinInput] = useState("");
  const [rotateStep, setRotateStep] = useState<0 | 1>(0);
  const [savedNote, setSavedNote] = useState("");

  useEffect(() => {
    if (open) {
      setNameInput(room.name);
      setPinInput("");
      setRotateStep(0);
      setSavedNote("");
    }
  }, [open, room.name]);

  const isOwner = Boolean(you && you.clientId === room.ownerId);
  const pinValid = isValidNewPin(pinInput);
  const combinedMembers = [
    ...room.peers.map((p) => ({
      clientId: p.clientId, nickname: p.nickname, avatarColor: p.avatarColor, avatarUrl: p.avatarUrl,
      role: (p.role ?? (p.isOwner ? "owner" : "member")) as RoleId, online: true,
    })),
    ...(room.members || [])
      .filter((m) => !room.peers.some((p) => p.clientId === m.clientId))
      .map((m) => ({
        clientId: m.clientId, nickname: m.nickname, avatarColor: m.avatarColor, avatarUrl: m.avatarUrl,
        role: (m.role ?? (m.isOwner ? "owner" : "member")) as RoleId, online: false,
      })),
  ].sort((a, b) => a.nickname.localeCompare(b.nickname, "tr"));

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="flex h-[min(88vh,560px)] w-[min(92vw,540px)] max-w-[540px] flex-col overflow-hidden">
        <DialogHeader className="mb-3 shrink-0 pr-8">
          <DialogTitle>Sunucu Ayarları</DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="general" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="grid w-full shrink-0 grid-cols-3">
            <TabsTrigger value="general">Genel</TabsTrigger>
            <TabsTrigger value="security">Güvenlik ve Davet</TabsTrigger>
            <TabsTrigger value="roles">Roller ({combinedMembers.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="general" className={TAB_BODY}>
            <div className="flex items-center gap-4 rounded-xl border border-[#282934] bg-[#121217] p-3.5">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-kordon-red text-lg font-bold text-white">
                {room.iconUrl ? (
                  <img src={room.iconUrl} alt={room.name} className="h-full w-full object-cover" />
                ) : (
                  room.name.slice(0, 2).toUpperCase()
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#f4f4f6]">{room.name}</div>
                <div className="text-xs text-[#828694]">Sunucu simgesini değiştir veya kırp</div>
              </div>
              <button
                type="button"
                onClick={() => { onClose(); onOpenIconModal(); }}
                className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#23242e] px-3 py-2 text-xs font-semibold text-[#f4f4f6] hover:bg-[#2f313e]"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Görsel değiştir
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!nameInput.trim()) return;
                onUpdateName(nameInput.trim());
                setSavedNote("Sunucu adı güncellendi.");
              }}
              className="space-y-2"
            >
              <label className="block text-xs font-semibold text-[#b2b5be]">
                Sunucu adı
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
                  Kaydet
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
                setSavedNote("Sunucu PIN'i güncellendi.");
              }}
              className="space-y-2.5 rounded-xl border border-[#282934] bg-[#121217] p-3.5"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f4f6]">
                <KeyRound className="h-4 w-4 text-kordon-red" />
                <span>
                  Sunucu PIN'i{" "}
                  <span className="text-xs font-normal text-[#828694]">
                    ({room.hasPin ? "açık" : "kapalı"})
                  </span>
                </span>
              </div>
              <p className="text-xs text-[#828694]">İlk katılımda sorulur.</p>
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
                  placeholder="4 haneli PIN"
                  aria-label="Yeni sunucu PIN'i"
                  className={PIN_INPUT_CLASS}
                />
                <button
                  type="submit"
                  disabled={!pinValid}
                  className="h-9 shrink-0 rounded-md bg-kordon-red px-3.5 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
                >
                  PIN'i Kaydet
                </button>
                {room.hasPin && (
                  <button
                    type="button"
                    onClick={() => { onUpdatePin(null); setSavedNote("Sunucu PIN'i kaldırıldı."); }}
                    className="h-9 shrink-0 rounded-md bg-[#23242e] px-3 text-xs font-medium text-kordon-red hover:bg-kordon-red/15"
                  >
                    PIN'i Kaldır
                  </button>
                )}
              </div>
              {pinInput.length > 0 && !pinValid && (
                <p className="text-[11px] text-[#f0b232]">4 rakam gir.</p>
              )}
            </form>

            <div className="space-y-2.5 rounded-xl border border-[#282934] bg-[#121217] p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#f4f4f6]">Davet Kodu</div>
                  <div className="truncate text-xs text-[#828694]">{room.inviteCode}</div>
                </div>
                {rotateStep === 0 && (
                  <button
                    type="button"
                    onClick={() => setRotateStep(1)}
                    className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#23242e] px-3 py-2 text-xs font-semibold text-[#f4f4f6] hover:bg-[#2f313e]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Kodu Yenile
                  </button>
                )}
              </div>

              {rotateStep === 1 && (
                <div className="shrink-0 rounded-lg border border-kordon-red/60 bg-kordon-red/10 p-3 text-center text-xs text-[#f4f4f6]">
                  <p>Yenilersen eski kod çalışmaz. Üyeler sunucuda kalır.</p>
                  <ConfirmActions
                    className="mt-2.5"
                    cancelLabel="Vazgeç"
                    confirmLabel="Kodu Yenile"
                    onCancel={() => setRotateStep(0)}
                    onConfirm={() => {
                      onRotateInvite();
                      setRotateStep(0);
                      setSavedNote("Davet kodu yenilendi.");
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
                      {m.role === "owner" && <Crown className="h-3.5 w-3.5 text-[#f0b232]" />}
                      {m.role === "admin" && <Shield className="h-3.5 w-3.5 text-kordon-red" />}
                    </div>
                    <div className="text-[11px] text-[#828694]">
                      {ROLE_LABELS[m.role]} {m.online ? "• Çevrimiçi" : "• Çevrimdışı"}
                    </div>
                  </div>
                </div>

                {isOwner && m.role !== "owner" && (
                  <button
                    type="button"
                    onClick={() => onSetMemberRole(m.clientId, m.role === "admin" ? "member" : "admin")}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      m.role === "admin"
                        ? "bg-kordon-red/20 text-[#f4f4f6] hover:bg-kordon-red/35"
                        : "bg-[#23242e] text-[#b2b5be] hover:bg-[#2f313e] hover:text-white"
                    }`}
                  >
                    {m.role === "admin" ? "Yöneticiliği al" : "Yönetici yap"}
                  </button>
                )}
              </div>
            ))}
          </TabsContent>
        </Tabs>

        <div className="mt-3 h-4 shrink-0 text-xs font-medium text-kordon-green">{savedNote}</div>
      </DialogContent>
    </Dialog>
  );
}
