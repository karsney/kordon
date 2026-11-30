/**
 * Sınırlı (bounded) WebRTC toparlanma politikası.
 *
 * Amaç: geçici bir ICE/SDP arızasından sonra kontrollü sayıda deneme yapmak,
 * aynı arıza sürerken sonsuz yeniden deneme (retry fırtınası) üretmemek.
 * Saf zaman/sayaç mantığıdır; tarayıcı API'si çağırmaz, bu yüzden deterministik
 * olarak test edilebilir.
 */
export type RecoveryKind = "ice" | "reset" | "sdp";

interface Budget {
  windowStart: number;
  attempts: number;
  lastAttemptAt: number;
}

export class BoundedRecovery {
  private budgets = new Map<RecoveryKind, Budget>();

  constructor(
    private readonly windowMs: number = 60_000,
    private readonly maxAttemptsPerWindow: number = 2,
    private readonly minGapMs: number = 1_500
  ) {}

  canAttempt(kind: RecoveryKind, now: number = Date.now()): boolean {
    const b = this.budgets.get(kind);
    if (!b) return true;
    if (now - b.windowStart >= this.windowMs) return true;
    if (now - b.lastAttemptAt < this.minGapMs) return false;
    return b.attempts < this.maxAttemptsPerWindow;
  }

  noteAttempt(kind: RecoveryKind, now: number = Date.now()): void {
    const b = this.budgets.get(kind);
    if (!b || now - b.windowStart >= this.windowMs) {
      this.budgets.set(kind, { windowStart: now, attempts: 1, lastAttemptAt: now });
      return;
    }
    b.attempts += 1;
    b.lastAttemptAt = now;
  }

  /** Bağlantı sağlıklıysa bütçeyi tazele: sonraki gerçek arıza yeniden denenebilir. */
  markHealthy(kind?: RecoveryKind): void {
    if (kind) this.budgets.delete(kind);
    else this.budgets.clear();
  }

  attempts(kind: RecoveryKind, now: number = Date.now()): number {
    const b = this.budgets.get(kind);
    if (!b || now - b.windowStart >= this.windowMs) return 0;
    return b.attempts;
  }
}

/**
 * Eş başına oturum tazeleme bütçesi.
 *
 * `BoundedRecovery` bağlantı "connected" olduğunda sıfırlanır; oysa kısa sürede
 * tekrar bozulan bir ağda bu, sınırsız tazeleme döngüsüne yol açabilir. Bu bütçe
 * "connected" durumundan bağımsız olarak kayan bir pencerede sayar. Kullanıcı
 * açıkça yeniden denemek istediğinde `clear(peerId)` ile temizlenir.
 */
export class ResetBudget {
  private history = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number = 5 * 60_000,
    private readonly maxPerWindow: number = 3
  ) {}

  canReset(peerId: string, now: number = Date.now()): boolean {
    return this.recent(peerId, now).length < this.maxPerWindow;
  }

  noteReset(peerId: string, now: number = Date.now()): void {
    const list = this.recent(peerId, now);
    list.push(now);
    this.history.set(peerId, list);
  }

  clear(peerId?: string): void {
    if (peerId) this.history.delete(peerId);
    else this.history.clear();
  }

  private recent(peerId: string, now: number): number[] {
    const list = (this.history.get(peerId) ?? []).filter((t) => now - t < this.windowMs);
    this.history.set(peerId, list);
    return list;
  }
}
