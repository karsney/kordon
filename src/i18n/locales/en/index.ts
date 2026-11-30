import { chat } from "./chat.ts";
import { common } from "./common.ts";
import { errors } from "./errors.ts";
import { modals } from "./modals.ts";
import { settings } from "./settings.ts";
import { voice } from "./voice.ts";

export const en = {
  common,
  settings,
  modals,
  voice,
  chat,
  errors,
} as const;
