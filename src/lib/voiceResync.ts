import type { ClientToServerMessage, StreamConfig } from "../types/protocol";
import type { MediaTransport } from "../types/mediaTransport";
import { streamInfoOf } from "./sessionHelpers";

interface VoiceResyncParams {
  rtc: MediaTransport | null;
  send: (msg: ClientToServerMessage) => void;
  localStreaming: boolean;
  streamConfig: StreamConfig;
  watchedPeerIds: string[];
}

/**
 * Sinyal yeniden bağlandıktan sonra ses oturumunu tazele.
 *
 * Sıra önemlidir: önce eş PeerConnection'ları sağlıklı hale getir, sonra
 * yayın durumunu yeniden ilan et, en son izleme isteklerini tekrarla. Böylece
 * eski oturumun geç gelen sinyalleri yeni medya yolunu kilitlemez.
 */
export async function resyncVoiceSession({
  rtc, send, localStreaming, streamConfig, watchedPeerIds,
}: VoiceResyncParams): Promise<void> {
  await rtc?.reconcileAfterReconnect();
  if (localStreaming) {
    send({ type: "stream-state", streaming: true, streamInfo: streamInfoOf(streamConfig) });
  }
  for (const peerId of watchedPeerIds) {
    rtc?.markWatchingPeer(peerId, true);
    send({ type: "stream-watch", targetPeerId: peerId });
  }
}
