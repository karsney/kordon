import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, Trash2, Upload } from "lucide-react";
import { useI18n } from "../i18n";
import { AVATAR_COLORS } from "../lib/storage";
import { validateAvatarFile } from "../lib/avatarCompressor";
import {
  exportProfileBackup,
  parseProfileBackup,
  type ProfileBackup,
} from "../lib/profileBackup";
import { UserAvatar } from "./UserAvatar";
import { AvatarCropModal } from "./AvatarCropModal";
import { ConfirmActions } from "./ui/confirm-actions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface ProfileSettingsTabProps {
  nickname: string;
  avatarColor: string;
  avatarUrl?: string;
  onChange: (nickname: string, avatarColor: string, avatarUrl?: string) => void;
  onRestoreBackup: (backup: ProfileBackup) => void;
  onResetProfile: () => void;
}

export function ProfileSettingsTab({
  nickname,
  avatarColor,
  avatarUrl,
  onChange,
  onRestoreBackup,
  onResetProfile,
}: ProfileSettingsTabProps) {
  const { t } = useI18n();
  const [name, setName] = useState(nickname);
  const [color, setColor] = useState(avatarColor);
  const [photo, setPhoto] = useState(avatarUrl);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pendingBackup, setPendingBackup] = useState<ProfileBackup | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const nicknameId = useId();
  const nextName = name.trim();
  const canSaveName = nextName.length >= 2 && nextName !== nickname;

  useEffect(() => {
    setName(nickname);
    setColor(avatarColor);
    setPhoto(avatarUrl);
  }, [nickname, avatarColor, avatarUrl]);

  useEffect(() => {
    return () => {
      if (cropSrc) URL.revokeObjectURL(cropSrc);
    };
  }, [cropSrc]);

  const commit = (nextName: string, nextColor: string, nextPhoto?: string) => {
    const trimmed = nextName.trim();
    if (trimmed.length >= 2) {
      onChange(trimmed, nextColor, nextPhoto ?? "");
      toast.success(t("settings.profile.profileSaved"));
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

      <div className="flex flex-col gap-3 rounded-xl border border-[#2c2e33] bg-[#232428] p-5">
        <div>
          <h3 className="text-sm font-semibold text-[#f2f3f5]">
            {t("settings.profile.backupTitle")}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#a1a4af]">
            {t("settings.profile.backupDesc")}
          </p>
        </div>

        <input
          ref={backupFileRef}
          type="file"
          accept=".kordon,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBackupStatus(null);
            void file
              .text()
              .then((text) => {
                const parsed = parseProfileBackup(text);
                if (!parsed.ok) {
                  setBackupStatus({
                    kind: "error",
                    text: t(`settings.profile.backupErrors.${parsed.error}`),
                  });
                  return;
                }
                setPendingBackup(parsed.backup);
              })
              .catch(() => {
                setBackupStatus({
                  kind: "error",
                  text: t("settings.profile.backupErrors.READ_FAILED"),
                });
              });
          }}
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const exported = exportProfileBackup();
              setBackupStatus({
                kind: exported ? "ok" : "error",
                text: exported
                  ? t("settings.profile.exportSuccess")
                  : t("settings.profile.exportFailed"),
              });
              if (exported) {
                toast.success(t("settings.profile.exportSuccess"));
              }
            }}
            className="flex h-9 items-center gap-2 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#313338]"
          >
            <Download className="h-3.5 w-3.5" />
            {t("settings.profile.exportBackup")}
          </button>
          <button
            type="button"
            onClick={() => backupFileRef.current?.click()}
            className="flex h-9 items-center gap-2 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#f2f3f5] transition-colors hover:bg-[#313338]"
          >
            <Upload className="h-3.5 w-3.5" />
            {t("settings.profile.importBackup")}
          </button>
        </div>

        {backupStatus && (
          <p
            role={backupStatus.kind === "error" ? "alert" : "status"}
            className={`text-xs ${backupStatus.kind === "error" ? "text-kordon-red" : "text-kordon-green"}`}
          >
            {backupStatus.text}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-kordon-red/30 bg-[#232428] p-5">
        <div>
          <h3 className="text-sm font-semibold text-[#f2f3f5]">
            {t("settings.profile.resetTitle")}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#a1a4af]">
            {t("settings.profile.resetDesc")}
          </p>
        </div>

        {!confirmReset ? (
          <div>
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="flex h-9 items-center gap-2 rounded-md bg-kordon-red/15 px-3.5 text-xs font-semibold text-kordon-red transition-colors hover:bg-kordon-red hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("settings.profile.resetAction")}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-lg border border-kordon-red/40 bg-[#18191c] p-3.5">
            <p className="flex items-start gap-2 text-xs leading-relaxed text-[#f2f3f5]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f0b232]" />
              <span>{t("settings.profile.resetWarning")}</span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmReset(false);
                  onResetProfile();
                }}
                className="h-8 rounded-md bg-kordon-red px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#a51919]"
              >
                {t("settings.profile.resetConfirmAction")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="h-8 rounded-md bg-[#2b2d31] px-3.5 text-xs font-semibold text-[#dbdee1] transition-colors hover:bg-[#313338]"
              >
                {t("common.actions.cancel")}
              </button>
            </div>
          </div>
        )}
      </div>

      <Dialog
        open={pendingBackup !== null}
        onOpenChange={(open) => {
          if (!open) setPendingBackup(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#f0b232]" />
              {t("settings.profile.importConfirmTitle")}
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">
              {t("settings.profile.importConfirmDesc", {
                name: pendingBackup?.profile.nickname ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <ConfirmActions
            onCancel={() => setPendingBackup(null)}
            onConfirm={() => {
              if (!pendingBackup) return;
              const next = pendingBackup;
              setPendingBackup(null);
              onRestoreBackup(next);
              toast.success(t("settings.profile.importSuccess"));
            }}
            confirmLabel={t("settings.profile.importConfirmAction")}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
