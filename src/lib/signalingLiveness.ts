/**
 * WebSocket canlılık kararı (saf).
 *
 * Yarım kalmış bir soket "açık" görünürken sunucudan çerçeve gelmez; bu durumda
 * ICE sinyalleri sessizce kaybolur. Karar mantığı ayrı tutulur ki ping fırtınası
 * üretmediği ve zaman aşımında tek bir kapanma istediği deterministik test edilsin.
 *
 * Arka planda çalışan pencerelerde tarayıcı zamanlayıcıları geciktirebilir. Bu
 * yüzden ölçüm aralığı beklenenden çok uzun açıldıysa sessizlik "ölçülemedi"
 * sayılır: bir kez ping atılıp yeni bir gözlem penceresi açılır. Gerçekten ölü
 * soket bir sonraki tam pencerede yine yakalanır; sağlıklı soket gereksiz yere
 * kapatılmaz.
 */
export type LivenessAction = "idle" | "ping" | "probe" | "reconnect";

export function decideLiveness(
  now: number,
  lastInboundAt: number,
  lastPingAt: number,
  keepaliveMs: number,
  pongTimeoutMs: number,
  lastTickAt: number = now,
  lastProbeAt: number = 0
): LivenessAction {
  const silentFor = now - lastInboundAt;
  const tickDelayed = now - lastTickAt > keepaliveMs * 2;
  const canProbe = lastProbeAt === 0 || lastInboundAt >= lastProbeAt;
  if (tickDelayed && silentFor >= keepaliveMs && canProbe) {
    return "probe";
  }
  if (lastPingAt > lastInboundAt) {
    return now - lastPingAt >= pongTimeoutMs ? "reconnect" : "idle";
  }
  return silentFor >= keepaliveMs ? "ping" : "idle";
}
