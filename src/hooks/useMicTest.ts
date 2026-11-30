import { useCallback, useEffect, useRef, useState } from "react";
import { APP_CONFIG } from "../config/appConfig";
import { useI18n } from "../i18n";
import type { AppSettings } from "../types/protocol";
import {
  AutoVadTracker,
  buildStudioMicChain,
  createRnnoiseNode,
  dbToMeterPct,
  measureAnalyserDb,
} from "../lib/rnnoiseEngine";

export function useMicTest() {
  const { t } = useI18n();
  const [testing, setTesting] = useState(false);
  const [levelPct, setLevelPct] = useState(0);
  const [autoThresholdPct, setAutoThresholdPct] = useState<number>(
    APP_CONFIG.defaultSettings.vadThreshold
  );
  const [errorState, setErrorState] = useState<{ reason?: string } | null>(null);

  const genRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const chainCleanupRef = useRef<(() => void) | null>(null);
  const gateGainRef = useRef<GainNode | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const micModeRef = useRef<AppSettings["micMode"]>("vad");
  const autoVadSensitivityRef = useRef<boolean>(true);
  const vadThresholdRef = useRef<number>(APP_CONFIG.defaultSettings.vadThreshold);
  const autoVadRef = useRef(new AutoVadTracker());
  const gateOpenRef = useRef(false);
  const holdUntilRef = useRef(0);
  const lastAutoRoundedRef = useRef<number>(APP_CONFIG.defaultSettings.vadThreshold);

  const syncGateSettings = useCallback(
    (
      micMode: AppSettings["micMode"],
      autoVadSensitivity: boolean,
      vadThreshold: number
    ) => {
      micModeRef.current = micMode;
      autoVadSensitivityRef.current = autoVadSensitivity;
      vadThresholdRef.current = vadThreshold;
      if (micMode === "ptt" && gateGainRef.current && ctxRef.current) {
        gateOpenRef.current = true;
        gateGainRef.current.gain.setTargetAtTime(1, ctxRef.current.currentTime, 0.008);
      }
    },
    []
  );

  const stopTest = useCallback(() => {
    genRef.current += 1;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.srcObject = null;
      audioElRef.current = null;
    }
    if (chainCleanupRef.current) {
      chainCleanupRef.current();
      chainCleanupRef.current = null;
    }
    gateGainRef.current = null;
    gateOpenRef.current = false;
    holdUntilRef.current = 0;

    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    if (ctxRef.current) {
      void ctxRef.current.close();
      ctxRef.current = null;
    }
    setTesting(false);
    setLevelPct(0);
  }, []);

  const startTest = useCallback(
    async (draft: AppSettings) => {
      stopTest();
      const myGen = genRef.current;
      micModeRef.current = draft.micMode;
      autoVadSensitivityRef.current = draft.autoVadSensitivity;
      vadThresholdRef.current = draft.vadThreshold;
      autoVadRef.current.reset();
      setErrorState(null);

      try {
        // Loopback disables browser AEC/NS/AGC so RNNoise + gate match live calls cleanly
        const raw = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId:
              draft.micDeviceId && draft.micDeviceId !== "default"
                ? { exact: draft.micDeviceId }
                : undefined,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1,
          },
          video: false,
        });
        if (myGen !== genRef.current) {
          for (const t of raw.getTracks()) t.stop();
          return;
        }
        streamRef.current = raw;

        const ctx = new AudioContext({ sampleRate: 48000 });
        ctxRef.current = ctx;
        void ctx.resume().catch(() => {});

        const rnnoiseNode = draft.noiseSuppression
          ? await createRnnoiseNode(ctx)
          : null;
        if (myGen !== genRef.current) {
          if (rnnoiseNode) {
            try {
              rnnoiseNode.disconnect();
              rnnoiseNode.destroy();
            } catch {
              // ignore
            }
          }
          return;
        }

        const src = ctx.createMediaStreamSource(raw);
        const chain = buildStudioMicChain(
          ctx,
          src,
          rnnoiseNode,
          draft.noiseSuppression
        );
        const startOpen = draft.micMode === "ptt";
        gateOpenRef.current = startOpen;
        chain.gateGain.gain.setValueAtTime(startOpen ? 1 : 0, ctx.currentTime);

        const dest = ctx.createMediaStreamDestination();
        chain.gateGain.connect(dest);

        chainCleanupRef.current = chain.cleanup;
        gateGainRef.current = chain.gateGain;

        const audio = new Audio();
        audio.autoplay = true;
        audio.srcObject = dest.stream;
        const sinkCapable = audio as HTMLAudioElement & {
          setSinkId?: (id: string) => Promise<void>;
        };
        if (typeof sinkCapable.setSinkId === "function") {
          await sinkCapable.setSinkId(draft.outputDeviceId || "default").catch(() => {});
        }
        if (myGen !== genRef.current) {
          audio.pause();
          audio.srcObject = null;
          return;
        }
        audioElRef.current = audio;
        void audio.play().catch(() => {});

        const buf = new Float32Array(chain.analyser.fftSize);
        timerRef.current = window.setInterval(() => {
          const db = measureAnalyserDb(chain.analyser, buf);
          const pct = dbToMeterPct(db);
          setLevelPct(Math.round(pct));

          if (micModeRef.current === "vad" && gateGainRef.current) {
            const now = performance.now();
            let thresholdPct = vadThresholdRef.current;
            if (autoVadSensitivityRef.current) {
              thresholdPct = autoVadRef.current.update(db, gateOpenRef.current);
              const rounded = Math.round(thresholdPct);
              if (rounded !== lastAutoRoundedRef.current) {
                lastAutoRoundedRef.current = rounded;
                setAutoThresholdPct(rounded);
              }
            }

            if (pct >= thresholdPct) {
              holdUntilRef.current = now + APP_CONFIG.audio.vadHoldMs;
              if (!gateOpenRef.current) {
                gateOpenRef.current = true;
                gateGainRef.current.gain.setTargetAtTime(1, ctx.currentTime, 0.008);
              }
            } else if (
              gateOpenRef.current &&
              now >= holdUntilRef.current &&
              pct < Math.max(0, thresholdPct - 7)
            ) {
              gateOpenRef.current = false;
              gateGainRef.current.gain.setTargetAtTime(0, ctx.currentTime, 0.07);
            }
          }
        }, APP_CONFIG.audio.vadPollIntervalMs);
        setTesting(true);
      } catch (err) {
        if (myGen !== genRef.current) return;
        stopTest();
        setErrorState({
          reason: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [stopTest]
  );

  useEffect(() => () => stopTest(), [stopTest]);

  const error = errorState
    ? t("errors.micOpenFailed", {
        reason: errorState.reason ?? t("errors.noPermission"),
      })
    : "";

  return {
    testing,
    levelPct,
    autoThresholdPct,
    error,
    startTest,
    stopTest,
    syncGateSettings,
  };
}
