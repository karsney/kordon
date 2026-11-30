/**
 * Uzak eşin medya izlerini sınıflandırma ve yerel video kopyası yardımcıları.
 *
 * Kordon tek bir PeerConnection içinde üç akış taşır: mikrofon sesi (sesli sohbet),
 * ekran videosu ve ekran sesi. `ontrack` olayı m-line sırasına bağlıdır; bu yüzden
 * "hatırlanan ses akışı kimliği"ne dayalı tamamlayıcı mantık, yeniden pazarlık
 * (renegotiation) veya eş PeerConnection değişimi sonrası yeni akış kimliğini
 * yanlışlıkla "ekran sesi" sayabiliyordu. Bu modül sınıflandırmayı gönderen
 * tarafın ilan ettiği ekran akış kimliğine ve akışın video içerip içermediğine
 * bağlar; böylece ses ve yayın birbirinden bağımsız değerlendirilir.
 */

export function isScreenAudioTrack(
  track: MediaStreamTrack,
  stream: MediaStream,
  expectedScreenStreamId: string | null,
  knownVoiceStreamId: string | null
): boolean {
  if (track.kind !== "audio") return false;
  // Ekran akışı her zaman bir video iziyle birlikte gelir; mikrofon akışı gelmez.
  if (stream.getVideoTracks().length > 0) return true;
  // Gönderen taraf ekran akışı kimliğini ilan ettiyse tek doğru ölçüt odur.
  // (Yeniden pazarlıkta ses akışı yeni bir kimlik alabilir; bu, sesi ekran
  // sesi saymak için bir neden değildir.)
  if (expectedScreenStreamId !== null) return stream.id === expectedScreenStreamId;
  // Eski oturumlarda (ekran kimliği henüz ilan edilmemişse) geriye dönük davranış.
  return knownVoiceStreamId !== null && stream.id !== knownVoiceStreamId;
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
