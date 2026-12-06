import type { MutableRefObject } from "react";
import type { ReactiveText } from "../i18n";
import type { MediaTransport } from "../types/mediaTransport";
import type { AppSettings, ClientToServerMessage } from "../types/protocol";
import { RtcEngine, type RemoteStreamEntry, type StreamStatsSnapshot } from "./rtcEngine";
import type { SignalingClient } from "./signalingClient";
import { soundEngine } from "./soundEngine";

interface SessionRtcFactoryParams {
  signalingRef: MutableRefObject<SignalingClient | null>;
  rtcRef: MutableRefObject<MediaTransport | null>;
  settings: AppSettings;
  setSpeakingIds: (ids: Record<string, boolean>) => void;
  setVoicePingMs: (ms: number | null) => void;
  setRemoteStreams: (streams: RemoteStreamEntry[]) => void;
  setRemoteCameraStreams: (streams: RemoteStreamEntry[]) => void;
  setStreamStats: (stats: StreamStatsSnapshot) => void;
  setLocalViewerCount: (count: number) => void;
  setLocalStreaming: (streaming: boolean) => void;
  setLocalStream: (stream: MediaStream | null) => void;
  onLocalCameraStopped?: () => void;
  setErrorBanner: (msg: ReactiveText | null) => void;
  setFailedPeerIds: (updater: (prev: string[]) => string[]) => void;
}

/** Creates the session RtcEngine instance with wired signaling and UI callbacks. */
export function createSessionRtcEngine(params: SessionRtcFactoryParams): RtcEngine {
  const send = (msg: ClientToServerMessage) => params.signalingRef.current?.send(msg);
  return new RtcEngine(
    {
      sendSignal: (targetPeerId, payload) => send({ type: "rtc-signal", targetPeerId, payload }),
      onSpeakingChange: params.setSpeakingIds,
      onVoicePingChange: params.setVoicePingMs,
      onRemoteStreamsChange: params.setRemoteStreams,
      onRemoteCameraStreamsChange: params.setRemoteCameraStreams,
      onStreamStats: params.setStreamStats,
      onStreamViewerCountChange: params.setLocalViewerCount,
      onLocalCameraStopped: params.onLocalCameraStopped,
      onLocalStreamStopped: () => {
        params.setLocalStreaming(false);
        params.setLocalStream(null);
        params.rtcRef.current?.setLocalPreviewActive(false);
        soundEngine.play("stream_off", { force: true });
        send({ type: "stream-state", streaming: false });
      },
      onError: (msg) => params.setErrorBanner(msg),
      onPeerConnectionIssue: (peerId, failed) => {
        params.setFailedPeerIds((prev) =>
          failed ? (prev.includes(peerId) ? prev : [...prev, peerId]) : prev.filter((id) => id !== peerId)
        );
      },
    },
    params.settings
  );
}
