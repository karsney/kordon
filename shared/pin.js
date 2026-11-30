/**
 * Kordon PIN sözleşmesi.
 *
 * Yeni PIN'ler yalnızca tam 4 ASCII rakamdır ve metin olarak saklanır; baştaki
 * sıfırlar korunur. Eski (0.12.0 öncesi) 2–12 karakterlik PIN'ler okuma/giriş
 * tarafında aynı kurallarla doğrulanmaya devam eder.
 */
export const NEW_PIN_LENGTH = 4;
export const NEW_PIN_PATTERN = /^[0-9]{4}$/;

/** Yeni PIN yalnızca tam 4 ASCII rakam olduğunda geçerlidir. */
export function isValidNewPin(value) {
  return typeof value === "string" && NEW_PIN_PATTERN.test(value);
}

/**
 * Yeni PIN girişini üç ayrı anlamdan birine çözer:
 * `absent` (alan hiç gönderilmedi), `clear` (boş/null → kilidi kaldır),
 * `set` (geçerli 4 rakam) veya `invalid` (sessizce değiştirilmemesi gereken değer).
 */
export function resolveNewPin(value) {
  if (value === undefined) return { status: "absent" };
  if (value === null || value === "") return { status: "clear" };
  if (!isValidNewPin(value)) return { status: "invalid" };
  return { status: "set", pin: value };
}

/** Eski ve yeni PIN'leri aynı normalize kuralla karşılaştırır (sayıya çevirmez). */
export function pinMatches(input, stored) {
  if (!stored) return false;
  return String(input ?? "").trim() === stored;
}
