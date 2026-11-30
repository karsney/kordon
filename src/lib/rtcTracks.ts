/**
 * Uzak eşin medya izlerini sınıflandırma ve yerel video kopyası yardımcıları.
 *
 * Kordon tek bir PeerConnection içinde üç akış taşır: mikrofon sesi,
 * ekran videosu ve ekran sesi. `ontrack` olayı m-line sırasına bağlıdır; bu
 * yüzden yeniden pazarlık veya eş değişimi sonrası gelen yeni ses akışı
 * kimliği hiçbir zaman ekran sesi sayılmamalıdır. Sınıflandırma yalnızca
 * gönderen tarafın ilan ettiği ekran akış kimliğine ve akışın video izi
 * taşımasına bağlanır.
 */

export function isScreenAudioTrack(
  track: MediaStreamTrack,
  stream: MediaStream,
  expectedScreenStreamId: string | null
): boolean {
  if (track.kind !== "audio") return false;
  if (stream.getVideoTracks().length > 0) return true;
  return expectedScreenStreamId !== null && stream.id === expectedScreenStreamId;
}

/** Yeniden izlemeye dönüldüğünde, zaten akan alıcı video izlerini toplar. */
export function collectInboundVideoTracks(pc: RTCPeerConnection): MediaStreamTrack[] {
  const tracks: MediaStreamTrack[] = [];
  for (const receiver of pc.getReceivers()) {
    const track = receiver.track;
    if (track && track.kind === "video" && !tracks.includes(track)) tracks.push(track);
  }
  return tracks;
}

/**
 * Alıcı video izlerini tek bir izlenebilir MediaStream'e koyar. Var olan akış
 * korunur; böylece aynı iz yeniden eklenirken oynatıcı kaynağı gereksiz yere
 * sıfırlanmaz. Değişiklik olduysa `true` döner.
 */
export function attachInboundVideoTracks(
  current: MediaStream | null,
  tracks: MediaStreamTrack[]
): { stream: MediaStream | null; changed: boolean } {
  if (tracks.length === 0) {
    return { stream: current, changed: false };
  }
  const stream = current ?? new MediaStream();
  let changed = current === null;
  for (const track of tracks) {
    if (!stream.getTracks().includes(track)) {
      stream.addTrack(track);
      changed = true;
    }
  }
  return { stream, changed };
}
