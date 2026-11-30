import { useEffect, useId, useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";
import { useI18n } from "../i18n";
import { AVATAR_COLORS } from "../lib/storage";
import { validateAvatarFile } from "../lib/avatarCompressor";
import { UserAvatar } from "./UserAvatar";
import { AvatarCropModal } from "./AvatarCropModal";

interface ProfileSettingsTabProps {
  nickname: string;
  avatarColor: string;
  avatarUrl?: string;
  onChange: (nickname: string, avatarColor: string, avatarUrl?: string) => void;
}

export function ProfileSettingsTab({
  nickname,
  avatarColor,
  avatarUrl,
  onChange,
}: ProfileSettingsTabProps) {
  const { t } = useI18n();
  const [name, setName] = useState(nickname);
  const [color, setColor] = useState(avatarColor);
  const [photo, setPhoto] = useState(avatarUrl);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const nicknameId = useId();
  const nextName = name.trim();
  const canSaveName = nextName.length >= 2 && nextName !== nickname;

  useEffect(() => {
    return () => {
      if (cropSrc) URL.revokeObjectURL(cropSrc);
    };
  }, [cropSrc]);

  const commit = (nextName: string, nextColor: string, nextPhoto?: string) => {
    const trimmed = nextName.trim();
    if (trimmed.length >= 2) {
      onChange(trimmed, nextColor, nextPhoto ?? "");
    }
  };

  const handleFile = (file: File) => {
    setPhotoError(null);
    try {
      validateAvatarFile(file);
      if (cropSrc) URL.revokeObjectURL(cropSrc);
      setCropSrc(URL.createObjectURL(file));
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : t("settings.profile.uploadFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-xl font-bold text-[#f2f3f5]">{t("settings.tabs.profile")}</h2>

      <div className="flex flex-col gap-4 rounded-xl border border-[#2c2e33] bg-[#232428] p-5">
        <div className="flex items-center gap-4">
          <UserAvatar
            nickname={name || nickname}
            avatarColor={color}
            avatarUrl={photo}
            size="xl"
          />

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex h-9 items-center gap-2 rounded-md bg-kordon-red px-3.5 text-xs font-semibold text-white transition-colors hover:ring-1 hover:ring-inset hover:ring-white/25"
              >
                <Upload className="h-3.5 w-3.5" />
                {photo ? t("settings.profile.changePhoto") : t("settings.profile.choosePhoto")}
              </button>
              {photo && (
                <button
                  type="button"
                  onClick={() => {
                    setPhoto(undefined);
                    setPhotoError(null);
                    commit(nickname, color, undefined);
                  }}
                  className="flex h-9 items-center gap-1.5 rounded-md bg-[#2b2d31] px-3 text-xs font-semibold text-[#dbdee1] transition-colors hover:bg-kordon-red hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("settings.profile.removePhoto")}
                </button>
              )}
            </div>
            {photoError && (
              <div className="text-xs text-kordon-red">{photoError}</div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-[#2c2e33] pt-3.5">
          {AVATAR_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                setColor(c);
                commit(nickname, c, photo);
              }}
              className={`h-6 w-6 rounded-full transition-transform hover:scale-110 ${
                color === c
                  ? "ring-2 ring-white ring-offset-2 ring-offset-[#232428]"
                  : "opacity-80 hover:opacity-100"
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      </div>

      <form onSubmit={(event) => {
        event.preventDefault();
        if (!canSaveName) return;
        commit(nextName, color, photo);
        setName(nextName);
        setNameSaved(true);
      }}>
        <label htmlFor={nicknameId} className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#b5bac1]">
          {t("settings.profile.usernameLabel")}
        </label>
        <div className="flex gap-2">
          <input
            id={nicknameId}
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setNameSaved(false);
            }}
            maxLength={24}
            className="h-10 min-w-0 flex-1 rounded-md border border-[#2c2e33] bg-[#18191c] px-3 text-sm text-[#f2f3f5] outline-none focus:border-kordon-red"
          />
          <button type="submit" disabled={!canSaveName} className="h-10 shrink-0 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-50 disabled:hover:ring-0">
            {t("common.actions.save")}
          </button>
        </div>
        <p role="status" className="mt-1.5 text-xs text-kordon-green">
          {nameSaved ? t("settings.profile.usernameSaved") : ""}
        </p>
      </form>

      <AvatarCropModal
        imageSrc={cropSrc}
        onCancel={() => setCropSrc(null)}
        onApply={(compressed) => {
          setPhoto(compressed);
          commit(nickname, color, compressed);
          setCropSrc(null);
        }}
        onError={(msg) => setPhotoError(msg)}
      />
    </div>
  );
}
