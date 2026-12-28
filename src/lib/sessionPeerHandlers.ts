import type { MediaTransport } from "../types/mediaTransport";
import type { PeerState, RoomSnapshot } from "../types/protocol";
import { soundEngine } from "./soundEngine";
import { upsertMember } from "./sessionHelpers";

type SetRoom = (updater: (prev: RoomSnapshot | null) => RoomSnapshot | null) => void;

export interface PeerMessageContext {
  rtc: () => MediaTransport | null;
  you: () => PeerState | null;
  /** Önceki eş durumunu güncel oda anlık görüntüsünden okur. */
  peer: (clientId: string) => PeerState | null;
  watched: () => string[];
  setRoom: SetRoom;
  setActiveView: (view: { kind: "text" | "voice"; channelId: string }) => void;
  setFailedPeerIds: (updater: (prev: string[]) => string[]) => void;
  requestWatch: (peerId: string) => void;
  dropWatch: (peerId: string) => void;
  resetLocalVoiceUi: () => void;
  clearPeerTyping: (clientId: string) => void;
}

/**
 * `peer-joined` / `peer-updated` / `peer-left` medya dalları.
 *
 * Davranış sözleşmesi:
 * - Eş yeniden göründüğünde eski PeerConnection bırakılmaz; sıfırlanıp
 *   kanaldaki eşlerle yeniden eşleştirilir.
 * - İzleme niyeti geçici kopmada korunur, eş yayın açtığında otomatik sürer.
 * - Niyet; yayın durunca veya eş ses kanalından çıkınca temizlenir.
 */
export function handlePeerJoined(ctx: PeerMessageContext, peer: PeerState): void {
  ctx.setRoom((prev) => {
    if (!prev) return prev;
    const oldPeer = prev.peers.find((p) => p.clientId === peer.clientId);
    const nextPeers = [...prev.peers.filter((p) => p.clientId !== peer.clientId), peer];
    const myChannel = ctx.you()?.channelId;
    if (myChannel && peer.channelId === myChannel) {
      // Karşı taraf sunucuya yeni soketle bağlanıp taze peer-joined yaydıysa
      // eski PeerSession ölü bağlantıda asılı kalabilir; giriş sesi çalmadan
      // eski oturumu hemen sıfırla.
      const sameMemberInChannel = Boolean(
        oldPeer && oldPeer.channelId === myChannel
      );
      if (!sameMemberInChannel) {
        soundEngine.play("join");
      }
      ctx.rtc()?.resetPeer(peer.clientId);
      void ctx.rtc()?.syncPeers(nextPeers.filter((p) => p.channelId === myChannel));
    } else if (myChannel && oldPeer?.channelId === myChannel) {
      ctx.rtc()?.resetPeer(peer.clientId);
      void ctx.rtc()?.syncPeers(nextPeers.filter((p) => p.channelId === myChannel));
    }
    return { ...prev, peers: nextPeers, members: upsertMember(prev.members, peer) };
  });
  if (peer.streaming && peer.channelId === ctx.you()?.channelId && ctx.watched().includes(peer.clientId)) {
    ctx.requestWatch(peer.clientId);
  }
}

/**
 * Kısa kopmadan dönen eş: üyelik hiç düşmedi, yalnız medya yolu tazelenir.
 * Çıkış/giriş veya yayın sesi çalınmaz; izleme niyeti korunur.
 */
export function handlePeerResumed(ctx: PeerMessageContext, peer: PeerState): void {
  ctx.setRoom((prev) => {
    if (!prev) return prev;
    const nextPeers = [...prev.peers.filter((p) => p.clientId !== peer.clientId), peer];
    const myChannel = ctx.you()?.channelId;
    if (myChannel && peer.channelId === myChannel) {
      // Soket kısa süre koptu; PeerConnection çoğu zaman sağlıklıdır.
      // Yalnız gerçekten kopmuş/kilitlenmiş oturumu tazele.
      void ctx.rtc()?.reconcilePeer(peer.clientId);
      void ctx.rtc()?.syncPeers(nextPeers.filter((p) => p.channelId === myChannel));
    }
    return { ...prev, peers: nextPeers, members: upsertMember(prev.members, peer) };
  });
  if (peer.streaming && peer.channelId === ctx.you()?.channelId && ctx.watched().includes(peer.clientId)) {
    ctx.requestWatch(peer.clientId);
  }
}

export function handlePeerUpdated(ctx: PeerMessageContext, peer: PeerState): void {
  const me = ctx.you();
  const previous = ctx.peer(peer.clientId);
  const myChannel = me?.channelId;
  const sameChannel = Boolean(myChannel && peer.channelId === myChannel);
  // Yayıncı geçici olarak döndü ama yayın durumu henüz bilinmiyor:
  // `streaming:false` burada bilinçli durdurma değildir.
  const pendingResume = Boolean(peer.streamingPending) && sameChannel;
  // Geçici beklenti sırasında tek seferlik izleme ipucu: yayıncı hâlâ
  // yayındaysa oturum erkenden kurulur; durduysa yayıncı tarafında no-op olur.
  const pendingProbe = pendingResume && peer.clientId !== me?.clientId;
  const streamResumed = Boolean(
    previous && (!previous.streaming || previous.streamingPending) && peer.streaming && sameChannel
  );
  const streamStopped = Boolean(previous?.streaming && !peer.streaming && !pendingResume);

  ctx.setRoom((prev) => {
    if (!prev) return prev;
    const nextPeers = prev.peers.map((p) => (p.clientId === peer.clientId ? peer : p));
    if (previous && peer.clientId !== me?.clientId && myChannel) {
      if (previous.channelId !== myChannel && peer.channelId === myChannel) {
        soundEngine.play("join");
      } else if (previous.channelId === myChannel && peer.channelId !== myChannel) {
        soundEngine.play("leave");
      } else if (peer.channelId === myChannel) {
        if (streamResumed && !previous.streamingPending) soundEngine.play("stream_on");
        else if (streamStopped) soundEngine.play("stream_off");
      }
    }
    if (peer.clientId === me?.clientId && previous && peer.channelId !== previous.channelId) {
      if (peer.channelId) {
        soundEngine.play("join", { force: true });
        ctx.setActiveView({ kind: "voice", channelId: peer.channelId });
        void ctx.rtc()?.joinVoiceChannel(nextPeers.filter((p) => p.channelId === peer.channelId));
      } else {
        soundEngine.play("leave", { force: true });
        ctx.resetLocalVoiceUi();
        void ctx.rtc()?.leaveVoiceChannel();
        // Yetkili ses bağlantısını kesti: görünümü metin kanalına al, sunucu
        // oturumu ve sohbet açık kalır. Yeniden bağlanma eski kanalı geri yüklemez.
        ctx.setActiveView({
          kind: "text",
          channelId: prev.channels.find((c) => c.kind === "text")?.id || "txt-genel",
        });
      }
    } else if (myChannel) {
      if (previous && peer.clientId !== me?.clientId) {
        const enteredMyChannel = previous.channelId !== myChannel && peer.channelId === myChannel;
        const leftMyChannel = previous.channelId === myChannel && peer.channelId !== myChannel;
        if (enteredMyChannel || leftMyChannel) {
          ctx.rtc()?.resetPeer(peer.clientId);
        }
      }
      void ctx.rtc()?.syncPeers(nextPeers.filter((p) => p.channelId === myChannel));
    }
    return { ...prev, peers: nextPeers, members: upsertMember(prev.members, peer) };
  });

  if ((streamResumed || pendingProbe) && peer.clientId !== me?.clientId && ctx.watched().includes(peer.clientId)) {
    // Var olan izleme niyeti gerçek yayın geri geldiğinde otomatik sürer.
    ctx.requestWatch(peer.clientId);
  }
  if (!pendingResume) {
    if (!peer.streaming) {
      ctx.dropWatch(peer.clientId);
      ctx.rtc()?.markWatchingPeer(peer.clientId, false);
    } else if (peer.clientId !== me?.clientId && peer.channelId !== myChannel) {
      // Kanal/izin kaybı: niyet temizlenir.
      ctx.dropWatch(peer.clientId);
      ctx.rtc()?.markWatchingPeer(peer.clientId, false);
    }
  }
}

export function handlePeerLeft(ctx: PeerMessageContext, clientId: string): void {
  ctx.clearPeerTyping(clientId);
  ctx.setRoom((prev) => {
    if (!prev) return prev;
    const left = prev.peers.find((p) => p.clientId === clientId);
    const nextPeers = prev.peers.filter((p) => p.clientId !== clientId);
    ctx.setFailedPeerIds((ids) => ids.filter((id) => id !== clientId));
    const myChannel = ctx.you()?.channelId;
    if (left && myChannel && left.channelId === myChannel) {
      soundEngine.play("leave");
      void ctx.rtc()?.syncPeers(nextPeers.filter((p) => p.channelId === myChannel));
    }
    return { ...prev, peers: nextPeers };
  });
  // Gerçek ayrılış (pencere doldu veya açık çıkış): izleme niyeti temizlenir.
  // Sunucunun bekleme penceresi kısa kopmada `peer-left` yaymaz; böylece
  // geçici kopmada niyet korunur, gerçek ayrılışta birikmez.
  ctx.dropWatch(clientId);
  ctx.rtc()?.markWatchingPeer(clientId, false);
}
