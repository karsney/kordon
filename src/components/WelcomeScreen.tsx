import { useState } from "react";
import { Cloud, LogIn, Plus } from "lucide-react";
import { AVATAR_COLORS } from "../lib/storage";
import { parseInviteInput } from "../lib/inviteCode";
import type { UserProfile } from "../types/protocol";
import { KordonLogo } from "./KordonLogo";

interface WelcomeScreenProps {
  profile: UserProfile | null;
  serverUrl: string;
  onSaveProfile: (nickname: string, avatarColor: string) => void;
  onCreateRoom: (roomName: string) => void;
  onJoinByCode: (inviteCode: string, pin?: string) => void;
  onOpenServerGuide: () => void;
}

export function WelcomeScreen({
  profile,
  serverUrl,
  onSaveProfile,
  onCreateRoom,
  onJoinByCode,
  onOpenServerGuide,
}: WelcomeScreenProps) {
  const [nickname, setNickname] = useState(profile?.nickname || "");
  const [avatarColor, setAvatarColor] = useState(
    profile?.avatarColor || AVATAR_COLORS[0]
  );
  const [mode, setMode] = useState<"choose" | "create" | "join">("choose");
  const [roomName, setRoomName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [pin, setPin] = useState("");
  const parsedInvite = parseInviteInput(inviteCode);

  if (!profile) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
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
              {(nickname.trim()[0] || "K").toUpperCase()}
            </div>
            <h1 className="text-xl font-bold text-[#f2f3f5]">Profilini Oluştur</h1>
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
            Kullanıcı Adı
          </label>
          <input
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="Kullanıcı adın"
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
            Devam Et
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
      <div className="w-full max-w-md rounded-xl border border-[#2c2e33] bg-[#232428] p-6 shadow-2xl">
        {mode === "choose" && (
          <div className="flex flex-col gap-3">
            <div className="mb-1 flex flex-col items-center gap-2.5">
              <KordonLogo className="h-11 w-11" />
              <h2 className="text-center text-lg font-bold text-[#f2f3f5]">
                Hoş geldin, {profile.nickname}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => setMode("join")}
              className="flex items-center justify-between rounded-lg border border-[#2c2e33] bg-[#2b2d31] px-4 py-3.5 text-left transition-colors hover:border-kordon-green hover:bg-[#313338]"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-kordon-green/20 text-kordon-green">
                  <LogIn className="h-5 w-5" />
                </div>
                <div>
                  <div className="font-semibold text-[#f2f3f5]">Davetle Katıl</div>
                  <div className="text-xs text-[#a1a4af]">Arkadaşından gelen daveti gir</div>
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => (serverUrl ? setMode("create") : onOpenServerGuide())}
              className="flex items-center justify-between rounded-lg border border-[#2c2e33] bg-[#2b2d31] px-4 py-3.5 text-left transition-colors hover:border-kordon-red hover:bg-[#313338]"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-kordon-red/20 text-kordon-red">
                  <Plus className="h-5 w-5" />
                </div>
                <div>
                  <div className="font-semibold text-[#f2f3f5]">{serverUrl ? "Sunucu Oluştur" : "Kendi Sunucunu Kur"}</div>
                  <div className="text-xs text-[#80848e]">
                    {serverUrl ? "Bağlı sunucunda yeni oda aç" : "Önce kendi ücretsiz sunucunu bağla"}
                  </div>
                </div>
              </div>
            </button>

            {serverUrl && <button
              type="button"
              onClick={onOpenServerGuide}
              className="mt-1 flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#2c2e33] px-3 py-2 text-xs font-medium text-[#b5bac1] transition-colors hover:border-kordon-red/60 hover:text-white"
            >
              <Cloud className="h-3.5 w-3.5 text-kordon-red" />
              Sunucu Adresini Değiştir
            </button>}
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
            <h2 className="text-lg font-bold text-[#f2f3f5]">Sunucu Oluştur</h2>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                Sunucu Adı
              </label>
              <input
                type="text"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Sunucu adı"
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
                Geri
              </button>
              <button
                type="submit"
                disabled={!roomName.trim()}
                className="rounded-md bg-kordon-red px-5 py-2 text-sm font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
              >
                Oluştur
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
              Sunucuya Katıl
            </h2>
            <div>
              <label htmlFor="welcome-invite" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                Davet kodu
              </label>
              <input
                id="welcome-invite"
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="KRD-4F8A"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={180}
                autoFocus
                required
                className="h-10 w-full rounded-md border border-[#2c2e33] bg-[#18191c] px-3 font-mono text-xs text-[#f2f3f5] outline-none focus:border-kordon-red"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
                Sunucu PIN'i (varsa)
              </label>
              <input
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="PIN (varsa)"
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
                Geri
              </button>
              <button
                type="submit"
                disabled={!parsedInvite}
                className="rounded-md bg-kordon-green px-5 py-2 text-sm font-semibold text-[#111214] hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
              >
                Katıl
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
