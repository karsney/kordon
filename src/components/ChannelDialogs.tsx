import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { NEW_PIN_LENGTH, isValidNewPin } from "../lib/pin";
import type { ChannelAccessLevel, ChannelInfo } from "../types/protocol";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const CHANNEL_INPUT_CLASS =
  "h-10 w-full rounded-md border border-[#282934] bg-[#121217] px-3 text-sm text-[#f4f4f6] outline-none focus:border-kordon-red";
const PIN_INPUT_CLASS = `${CHANNEL_INPUT_CLASS} tabular-nums`;

interface CreateChannelDialogProps {
  kind: "text" | "voice" | null;
  isOwner?: boolean;
  onClose: () => void;
  onCreate: (
    name: string,
    kind: "text" | "voice",
    minRole?: ChannelAccessLevel,
    pin?: string | null
  ) => void;
}

/** Modal dialog for creating a text or voice channel with optional role visibility & PIN. */
export function CreateChannelDialog({
  kind,
  isOwner = false,
  onClose,
  onCreate,
}: CreateChannelDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [minRole, setMinRole] = useState<ChannelAccessLevel>("everyone");
  const [pin, setPin] = useState("");

  useEffect(() => {
    if (kind) {
      setName("");
      setMinRole("everyone");
      setPin("");
    }
  }, [kind]);

  const pinValid = pin.length === 0 || isValidNewPin(pin);

  return (
    <Dialog open={kind !== null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {kind === "text" ? t("modals.channel.createTextTitle") : t("modals.channel.createVoiceTitle")}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !kind || !pinValid) return;
            onCreate(name.trim(), kind, minRole, pin.length > 0 ? pin : null);
            setName("");
            onClose();
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#b2b5be]">
              {t("modals.channel.nameLabel")}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("modals.channel.namePlaceholder")}
              maxLength={28}
              autoFocus
              required
              className={CHANNEL_INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#b2b5be]">
              {t("modals.channel.accessLabel")}
            </label>
            <Select value={minRole} onValueChange={(v) => setMinRole(v as ChannelAccessLevel)}>
              <SelectTrigger className={CHANNEL_INPUT_CLASS}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="everyone">{t("modals.channel.accessEveryone")}</SelectItem>
                <SelectItem value="admin">{t("modals.channel.accessAdmin")}</SelectItem>
                {isOwner && <SelectItem value="owner">{t("modals.channel.accessOwner")}</SelectItem>}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#b2b5be]">
              {t("modals.channel.pinLabel")}
            </label>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={NEW_PIN_LENGTH}
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, "").slice(0, NEW_PIN_LENGTH))}
              placeholder={t("modals.channel.pinPlaceholder")}
              className={PIN_INPUT_CLASS}
            />
            {!pinValid && <p className="text-[11px] text-[#f0b232]">{t("modals.channel.pinInvalid")}</p>}
            <p className="text-[11px] text-[#828694]">{t("modals.channel.pinCreateHint")}</p>
          </div>

          <button
            type="submit"
            disabled={!name.trim() || !pinValid}
            className="h-10 rounded-md bg-kordon-red text-sm font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45"
          >
            {t("common.actions.create")}
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface RenameChannelDialogProps {
  channel: ChannelInfo | null;
  isOwner?: boolean;
  onClose: () => void;
  onUpdate: (channelId: string, name: string, minRole?: ChannelAccessLevel, pin?: string | null) => void;
}

/** Modal dialog for editing an existing channel's name, role access, and PIN lock. */
export function RenameChannelDialog({
  channel,
  isOwner = false,
  onClose,
  onUpdate,
}: RenameChannelDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [minRole, setMinRole] = useState<ChannelAccessLevel>("everyone");
  const [pin, setPin] = useState("");
  const [clearPin, setClearPin] = useState(false);

  useEffect(() => {
    setName(channel?.name ?? "");
    setMinRole(channel?.minRole ?? "everyone");
    setPin("");
    setClearPin(false);
  }, [channel]);

  const pinValid = clearPin || pin.length === 0 || isValidNewPin(pin);

  return (
    <Dialog open={channel !== null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("modals.channel.editTitle")}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!channel || !name.trim() || !pinValid) return;
            const nextPin = clearPin ? null : pin.length > 0 ? pin : undefined;
            onUpdate(channel.id, name.trim(), minRole, nextPin);
            onClose();
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#b2b5be]">
              {t("modals.channel.nameLabel")}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("modals.channel.namePlaceholder")}
              maxLength={28}
              autoFocus
              required
              className={CHANNEL_INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#b2b5be]">
              {t("modals.channel.accessLabel")}
            </label>
            <Select value={minRole} onValueChange={(v) => setMinRole(v as ChannelAccessLevel)}>
              <SelectTrigger className={CHANNEL_INPUT_CLASS}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="everyone">{t("modals.channel.accessEveryone")}</SelectItem>
                <SelectItem value="admin">{t("modals.channel.accessAdmin")}</SelectItem>
                {isOwner && <SelectItem value="owner">{t("modals.channel.accessOwner")}</SelectItem>}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <label className="text-xs font-semibold text-[#b2b5be]">
                {t("modals.channel.pinLabel")}
                {channel?.hasPin && (
                  <span className="ml-1.5 font-normal text-[#828694]">
                    · {t("modals.channel.pinEnabled")}
                  </span>
                )}
              </label>
              {channel?.hasPin && (
                <button
                  type="button"
                  onClick={() => { setClearPin((v) => !v); setPin(""); }}
                  className="shrink-0 text-[11px] font-medium text-kordon-red hover:underline"
                >
                  {clearPin ? t("modals.channel.keepPin") : t("modals.channel.removePin")}
                </button>
              )}
            </div>
            {!clearPin && (
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={NEW_PIN_LENGTH}
                autoComplete="off"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, "").slice(0, NEW_PIN_LENGTH))}
                placeholder={
                  channel?.hasPin
                    ? t("modals.channel.pinChangePlaceholder")
                    : t("modals.channel.pinPlaceholder")
                }
                className={PIN_INPUT_CLASS}
              />
            )}
            {!pinValid && <p className="text-[11px] text-[#f0b232]">{t("modals.channel.pinInvalid")}</p>}
            {!clearPin && channel?.hasPin && (
              <p className="text-[11px] text-[#828694]">{t("modals.channel.pinKeepHint")}</p>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="h-10 rounded-md px-3 text-xs font-medium text-[#b2b5be] hover:bg-[#23242e] hover:text-white">
              {t("common.actions.cancel")}
            </button>
            <button type="submit" disabled={!name.trim() || !pinValid} className="h-10 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45">
              {t("common.actions.save")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface PinPromptDialogProps {
  open: boolean;
  roomLabel?: string;
  errorMsg?: string | null;
  onCancel: () => void;
  onSubmit: (pin: string) => void;
}

/** Prompts a new member for the server PIN when joining a PIN-protected room. */
export function PinPromptDialog({ open, roomLabel, errorMsg, onCancel, onSubmit }: PinPromptDialogProps) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  useEffect(() => { if (open) setPin(""); }, [open]);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onCancel(); }}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>
            {roomLabel
              ? t("modals.serverPin.titleWithRoom", { room: roomLabel })
              : t("modals.serverPin.title")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (pin.trim()) onSubmit(pin.trim()); }} className="flex flex-col gap-3">
          <p className="text-xs text-[#828694]">{t("modals.serverPin.description")}</p>
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder={t("modals.serverPin.placeholder")}
            maxLength={12}
            autoFocus
            className="h-10 w-full rounded-md border border-[#282934] bg-[#121217] px-3 text-sm tabular-nums text-[#f4f4f6] outline-none focus:border-kordon-red"
          />
          {errorMsg && <p role="alert" aria-live="polite" className="text-xs text-kordon-red">{errorMsg}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onCancel} className="h-9 rounded-md px-3 text-xs font-medium text-[#b2b5be] hover:bg-[#23242e] hover:text-white">
              {t("common.actions.cancel")}
            </button>
            <button type="submit" disabled={!pin.trim()} className="h-9 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45">
              {t("common.actions.join")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ChannelPinPromptDialogProps {
  channel: ChannelInfo | null;
  errorMsg?: string | null;
  onCancel: () => void;
  onSubmit: (channelId: string, pin: string) => void;
}

/** Prompts for a one-time channel PIN before entering a locked text or voice channel. */
export function ChannelPinPromptDialog({ channel, errorMsg, onCancel, onSubmit }: ChannelPinPromptDialogProps) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  useEffect(() => { if (channel) setPin(""); }, [channel]);

  return (
    <Dialog open={channel !== null} onOpenChange={(v) => { if (!v) onCancel(); }}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>
            {channel
              ? t("modals.channelPin.titleWithChannel", { channel: channel.name })
              : t("modals.channelPin.title")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (channel && pin.trim()) onSubmit(channel.id, pin.trim()); }} className="flex flex-col gap-3">
          <p className="text-xs text-[#828694]">{t("modals.channelPin.description")}</p>
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder={t("modals.channelPin.placeholder")}
            maxLength={12}
            autoFocus
            className="h-10 w-full rounded-md border border-[#282934] bg-[#121217] px-3 text-sm tabular-nums text-[#f4f4f6] outline-none focus:border-kordon-red"
          />
          {errorMsg && <p role="alert" aria-live="polite" className="text-xs text-kordon-red">{errorMsg}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onCancel} className="h-9 rounded-md px-3 text-xs font-medium text-[#b2b5be] hover:bg-[#23242e] hover:text-white">
              {t("common.actions.cancel")}
            </button>
            <button type="submit" disabled={!pin.trim()} className="h-9 rounded-md bg-kordon-red px-4 text-xs font-semibold text-white hover:ring-1 hover:ring-inset hover:ring-white/25 disabled:opacity-45">
              {t("modals.channelPin.unlock")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
