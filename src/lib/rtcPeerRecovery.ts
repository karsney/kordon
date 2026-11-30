/**
 * Eş başına sınırlı toparlanma kararı.
 *
 * ICE yeniden başlatma ucuzdur; tükenirse oturum tazelenir. Aynı ağ arızası
 * hem connectionState hem iceConnectionState olayı ürettiği için, ucuz deneme
 * sürerken gelen ikinci olay birleştirilir. Erken dönüş kör değildir: ilerleme
 * denetimi bağlantı gelmezse yeniden dener veya sınırlı reset'e geçer.
 *
 * Tarayıcı API'sini doğrudan yönetmez; motor durumu enjekte edilir.
 */
import type { PeerRecoveryKind, PeerSession } from "./rtcPeerSession";

/** Ucuz ICE toparlanmasının ilerleme göstermesi için tanınan süre. */
const ICE_PROGRESS_TIMEOUT_MS = 5_000;

export interface PeerRecoveryHost {
  session(peerId: string): PeerSession | undefined;
  canReset(peerId: string): boolean;
  noteReset(peerId: string): void;
  resetSession(peerId: string): void;
  markIssue(peerId: string, failed: boolean): void;
}

export function recoverPeer(
  host: PeerRecoveryHost,
  peerId: string,
  kind: PeerRecoveryKind
): void {
  const session = host.session(peerId);
  if (!session) return;

  if (kind === "ice") {
    // Ucuz deneme zaten çalışıyorsa ikinci durum olayını birleştir; kararı
    // ilerleme denetimi verir.
    if (session.iceRecoveryTimer !== null) return;
    if (session.recovery.canAttempt("ice")) {
      session.recovery.noteAttempt("ice");
      armIceProgressCheck(host, peerId, session);
      try {
        session.pc.restartIce();
      } catch {
        // Tarayıcı reddederse ilerleme denetimi sınırlı reset'e taşır.
      }
      return;
    }
    // ICE bütçesi gerçekten tükendi: mevcut sınırlı reset yoluna düşülür.
  }

  if (!session.recovery.canAttempt("reset") || !host.canReset(peerId)) {
    host.markIssue(peerId, true);
    return;
  }
  session.recovery.noteAttempt("reset");
  host.noteReset(peerId);
  host.resetSession(peerId);
}

function armIceProgressCheck(
  host: PeerRecoveryHost,
  peerId: string,
  session: PeerSession
): void {
  session.iceRecoveryTimer = window.setTimeout(() => {
    session.iceRecoveryTimer = null;
    if (host.session(peerId) !== session) return;
    const connection = session.pc.connectionState;
    const ice = session.pc.iceConnectionState;
    if (connection === "connected" || ice === "connected" || ice === "completed") return;
    recoverPeer(host, peerId, "ice");
  }, ICE_PROGRESS_TIMEOUT_MS);
}
