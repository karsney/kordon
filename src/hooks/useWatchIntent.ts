import { useCallback, useRef, useState } from "react";
import type { ClientToServerMessage } from "../types/protocol";
import type { MediaTransport, RemoteStreamEntry } from "../types/mediaTransport";

interface WatchIntentParams {
  rtcRef: { current: MediaTransport | null };
  /** Sinyal gönderim kanalı (WebSocket hazır değilken sessizce yutulur). */
  sendRef: { current: ((msg: ClientToServerMessage) => void) | null };
  remoteStreams: RemoteStreamEntry[];
}

/**
 * İzleme niyeti ("bu eşi izlemek istiyorum") tek yerde tutulur.
 *
 * Niyet, geçici bir soket/medya kopmasında silinmez; eş kanala dönüp yayın
 * açtığında otomatik sürer. Niyet yalnız kullanıcı bıraktığında, eş yayını
 * durdurduğunda/kanaldan çıktığında veya ses kanalından ayrılınca temizlenir.
 */
export function useWatchIntent({ rtcRef, sendRef, remoteStreams }: WatchIntentParams) {
  const [watchedPeerIds, setWatchedPeerIds] = useState<string[]>([]);
  const watchedRef = useRef<string[]>(watchedPeerIds);
  watchedRef.current = watchedPeerIds;
  const remoteStreamsRef = useRef<RemoteStreamEntry[]>(remoteStreams);
  remoteStreamsRef.current = remoteStreams;

  const requestWatch = useCallback((peerId: string) => {
    rtcRef.current?.markWatchingPeer(peerId, true);
    sendRef.current?.({ type: "stream-watch", targetPeerId: peerId });
  }, [rtcRef, sendRef]);

  const watchPeer = useCallback((peerId: string) => {
    setWatchedPeerIds((prev) => (prev.includes(peerId) ? prev : [...prev, peerId]));
    requestWatch(peerId);
    window.setTimeout(() => {
      if (watchedRef.current.includes(peerId) && !remoteStreamsRef.current.some((s) => s.peerId === peerId)) {
        requestWatch(peerId);
      }
    }, 3500);
  }, [requestWatch]);

  const unwatchPeer = useCallback((peerId: string) => {
    setWatchedPeerIds((prev) => prev.filter((id) => id !== peerId));
    rtcRef.current?.markWatchingPeer(peerId, false);
    sendRef.current?.({ type: "stream-unwatch", targetPeerId: peerId });
  }, [rtcRef, sendRef]);

  /**
   * Kullanıcı "Yeniden Dene" dediğinde: sınırlı tek oturum tazelemesi +
   * izleme isteğinin yeniden gönderilmesi. Kontrolsüz döngü yoktur; motor
   * tarafındaki bütçe ikinci denemeyi reddeder.
   */
  const retryWatchPeer = useCallback((peerId: string) => {
    if (!watchedRef.current.includes(peerId)) {
      setWatchedPeerIds((prev) => (prev.includes(peerId) ? prev : [...prev, peerId]));
    }
    requestWatch(peerId);
    void (async () => {
      await rtcRef.current?.retryPeer(peerId);
      requestWatch(peerId);
      window.setTimeout(() => {
        if (watchedRef.current.includes(peerId)) requestWatch(peerId);
      }, 900);
    })();
  }, [requestWatch, rtcRef]);

  const dropWatch = useCallback((peerId: string) => {
    setWatchedPeerIds((prev) => prev.filter((id) => id !== peerId));
  }, []);

  /**
   * Anlık görüntüde artık izlenebilir olmayan eşler için birikmiş niyeti
   * temizler. Geçici resume (`streamingPending`) çağıran tarafta korunur.
   */
  const pruneWatches = useCallback((keep: Set<string>) => {
    const dropped = watchedRef.current.filter((id) => !keep.has(id));
    if (dropped.length === 0) return;
    for (const peerId of dropped) rtcRef.current?.markWatchingPeer(peerId, false);
    setWatchedPeerIds((prev) => prev.filter((id) => keep.has(id)));
  }, [rtcRef]);

  const clearWatches = useCallback(() => setWatchedPeerIds([]), []);

  return {
    watchedPeerIds,
    watchedRef,
    remoteStreamsRef,
    requestWatch,
    watchPeer,
    unwatchPeer,
    retryWatchPeer,
    dropWatch,
    pruneWatches,
    clearWatches,
  };
}
