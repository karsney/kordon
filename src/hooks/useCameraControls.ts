import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { ReactiveText } from "../i18n";
import type { MediaTransport, RemoteStreamEntry } from "../types/mediaTransport";
import { soundEngine } from "../lib/soundEngine";

interface CameraControlParams {
  rtcRef: MutableRefObject<MediaTransport | null>;
  cameraDeviceId?: string;
  setErrorBanner: (msg: ReactiveText | null) => void;
}

export function useCameraControls({ rtcRef, cameraDeviceId, setErrorBanner }: CameraControlParams) {
  const [localCameraOn, setLocalCameraOn] = useState(false);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [remoteCameraStreams, setRemoteCameraStreams] = useState<RemoteStreamEntry[]>([]);
  const localCameraOnRef = useRef(false);
  localCameraOnRef.current = localCameraOn;
  const lastDeviceRef = useRef(cameraDeviceId);

  const stopCamera = useCallback(() => {
    rtcRef.current?.stopCamera();
    if (localCameraOnRef.current) soundEngine.play("stream_off", { force: true });
    setLocalCameraOn(false);
    setLocalCameraStream(null);
  }, [rtcRef]);

  const toggleCamera = useCallback(async () => {
    if (localCameraOnRef.current) {
      stopCamera();
      return;
    }
    try {
      const stream = await rtcRef.current?.startCamera(cameraDeviceId);
      if (!stream) return;
      setLocalCameraStream(stream);
      setLocalCameraOn(true);
      soundEngine.play("stream_on", { force: true });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setErrorBanner({ key: "errors.cameraFailed", params: { reason } });
    }
  }, [rtcRef, cameraDeviceId, setErrorBanner, stopCamera]);

  const resetCameraState = useCallback(() => {
    rtcRef.current?.stopCamera();
    setLocalCameraOn(false);
    setLocalCameraStream(null);
    setRemoteCameraStreams([]);
  }, [rtcRef]);

  const onLocalCameraStopped = useCallback(() => {
    setLocalCameraOn(false);
    setLocalCameraStream(null);
    soundEngine.play("stream_off", { force: true });
  }, []);

  useEffect(() => {
    if (lastDeviceRef.current === cameraDeviceId) return;
    lastDeviceRef.current = cameraDeviceId;
    if (!localCameraOnRef.current) return;
    void (async () => {
      try {
        const stream = await rtcRef.current?.startCamera(cameraDeviceId);
        if (stream) setLocalCameraStream(stream);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        setErrorBanner({ key: "errors.cameraFailed", params: { reason } });
        setLocalCameraOn(false);
        setLocalCameraStream(null);
      }
    })();
  }, [cameraDeviceId, rtcRef, setErrorBanner]);

  return {
    localCameraOn,
    localCameraStream,
    remoteCameraStreams,
    setRemoteCameraStreams,
    onLocalCameraStopped,
    toggleCamera,
    stopCamera,
    resetCameraState,
  };
}
