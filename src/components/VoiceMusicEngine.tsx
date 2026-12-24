import { useEffect, useRef } from "react";
import { computeMusicPosition } from "../../server-worker/shared/voiceMusic.js";
import type { VoiceMusicState } from "../types/protocol";
import { getServerNowMs } from "../lib/serverClock";
import {
  buildSoundCloudEmbedUrl,
  buildYouTubeEmbedUrl,
  sendSoundCloudCommand,
  sendYouTubeCommand,
} from "../lib/youtubeEmbed";

interface VoiceMusicEngineProps {
  music: VoiceMusicState | null;
  volume: number;
  muted: boolean;
  onProgress: (positionSec: number, durationSec: number) => void;
  onEmbedError: (failed: boolean) => void;
  onEnded: (itemId: string) => void;
}

const DRIFT_THRESHOLD_SEC = 4.0;
const SEEK_COOLDOWN_MS = 5000;
const TRUSTED_YOUTUBE_ORIGINS = new Set([
  "https://www.youtube.com",
  "https://www.youtube-nocookie.com",
]);
const SOUNDCLOUD_ORIGIN = "https://w.soundcloud.com";

/**
 * Hidden synchronized music engine supporting YouTube, SoundCloud, and direct HTTPS audio.
 * Kept mounted at app level while in a voice channel so music continues while browsing chat.
 */
export function VoiceMusicEngine({
  music,
  volume,
  muted,
  onProgress,
  onEmbedError,
  onEnded,
}: VoiceMusicEngineProps) {
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const scIframeRef = useRef<HTMLIFrameElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const readyRef = useRef(false);
  const ytPlayerStateRef = useRef<number>(-1);
  const lastSeekAtRef = useRef<number>(0);
  const playerTimeRef = useRef(0);
  const durationRef = useRef(0);
  const endedForIdRef = useRef<string | null>(null);
  const musicRef = useRef(music);
  const volumeRef = useRef({ volume, muted });

  musicRef.current = music;
  volumeRef.current = { volume, muted };

  const currentItem = music?.current ?? null;
  const currentId = currentItem?.id ?? null;
  const provider = currentItem?.provider || (currentItem?.videoId ? "youtube" : "audio");
  const videoId = currentItem?.videoId ?? "";
  const sourceUrl = currentItem?.sourceUrl ?? "";

  const applyVolume = () => {
    const { volume: vol, muted: isMuted } = volumeRef.current;
    const effective = isMuted ? 0 : Math.max(0, Math.min(100, Math.round(vol)));
    if (provider === "youtube" && ytIframeRef.current && readyRef.current) {
      sendYouTubeCommand(ytIframeRef.current, effective === 0 ? "mute" : "unMute");
      sendYouTubeCommand(ytIframeRef.current, "setVolume", [effective]);
    } else if (provider === "soundcloud" && scIframeRef.current && readyRef.current) {
      sendSoundCloudCommand(scIframeRef.current, "setVolume", effective);
    } else if (provider === "audio" && audioRef.current) {
      audioRef.current.volume = effective / 100;
      audioRef.current.muted = isMuted || effective === 0;
    }
  };

  const syncPlayback = (forceSeek = false) => {
    const state = musicRef.current;
    if (!state?.current) return;
    const expected = computeMusicPosition(state, getServerNowMs());
    const now = Date.now();
    const canDriftSeek = now - lastSeekAtRef.current >= SEEK_COOLDOWN_MS;

    if (provider === "youtube" && ytIframeRef.current && readyRef.current) {
      const isLive = durationRef.current > 86400;
      const shouldInitialSeek = forceSeek && expected > 1.5;
      const shouldDriftSeek =
        !forceSeek &&
        canDriftSeek &&
        ytPlayerStateRef.current === 1 &&
        Math.abs(playerTimeRef.current - expected) > DRIFT_THRESHOLD_SEC;
      if (!isLive && (shouldInitialSeek || shouldDriftSeek)) {
        sendYouTubeCommand(ytIframeRef.current, "seekTo", [expected, true]);
        playerTimeRef.current = expected;
        lastSeekAtRef.current = now;
      }
      sendYouTubeCommand(ytIframeRef.current, state.playing ? "playVideo" : "pauseVideo");
    } else if (provider === "soundcloud" && scIframeRef.current && readyRef.current) {
      const shouldInitialSeek = forceSeek && expected > 1.5;
      const shouldDriftSeek =
        !forceSeek && canDriftSeek && Math.abs(playerTimeRef.current - expected) > DRIFT_THRESHOLD_SEC;
      if (shouldInitialSeek || shouldDriftSeek) {
        sendSoundCloudCommand(scIframeRef.current, "seekTo", Math.round(expected * 1000));
        playerTimeRef.current = expected;
        lastSeekAtRef.current = now;
      }
      sendSoundCloudCommand(scIframeRef.current, state.playing ? "play" : "pause");
    } else if (provider === "audio" && audioRef.current) {
      const el = audioRef.current;
      const isLive = !Number.isFinite(el.duration) || el.duration <= 0 || el.duration > 86400;
      const shouldInitialSeek = forceSeek && expected > 1.5;
      const shouldDriftSeek =
        !forceSeek && canDriftSeek && Math.abs(el.currentTime - expected) > DRIFT_THRESHOLD_SEC;
      if (!isLive && (shouldInitialSeek || shouldDriftSeek)) {
        try {
          el.currentTime = expected;
          lastSeekAtRef.current = now;
        } catch {
          // ignore before metadata loads
        }
      }
      if (state.playing) void el.play().catch(() => {});
      else el.pause();
    }
  };

  useEffect(() => {
    readyRef.current = false;
    ytPlayerStateRef.current = -1;
    lastSeekAtRef.current = 0;
    playerTimeRef.current = 0;
    durationRef.current = 0;
    endedForIdRef.current = null;
  }, [currentId, provider, videoId, sourceUrl]);

  useEffect(() => {
    if (!currentId || provider === "audio") return;
    const handleMessage = (ev: MessageEvent) => {
      if (typeof ev.data !== "string") return;
      let payload: { event?: string; method?: string; value?: Record<string, unknown>; info?: Record<string, unknown> };
      try {
        payload = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (provider === "youtube" && TRUSTED_YOUTUBE_ORIGINS.has(ev.origin)) {
        if (payload.event === "onReady") {
          readyRef.current = true;
          onEmbedError(false);
          applyVolume();
          syncPlayback(true);
          return;
        }
        if (payload.event === "onError") {
          const code = Number(payload.info);
          if (code === 101 || code === 150 || code === 100 || code === 2) onEmbedError(true);
          return;
        }
        if (payload.event === "infoDelivery" && payload.info) {
          const info = payload.info;
          if (typeof info.errorCode === "number" && (info.errorCode === 101 || info.errorCode === 150)) {
            onEmbedError(true);
          }
          if (typeof info.playerState === "number") ytPlayerStateRef.current = info.playerState;
          if (typeof info.currentTime === "number") playerTimeRef.current = info.currentTime;
          if (typeof info.duration === "number" && info.duration > 0) durationRef.current = info.duration;
          if (typeof info.currentTime === "number" || typeof info.duration === "number") {
            onProgress(playerTimeRef.current, durationRef.current);
          }
          if (info.playerState === 0 && musicRef.current?.current && endedForIdRef.current !== musicRef.current.current.id) {
            endedForIdRef.current = musicRef.current.current.id;
            onEnded(musicRef.current.current.id);
          }
        }
      }

      if (provider === "soundcloud" && ev.origin === SOUNDCLOUD_ORIGIN) {
        if (payload.method === "ready") {
          readyRef.current = true;
          onEmbedError(false);
          sendSoundCloudCommand(scIframeRef.current, "addEventListener", "playProgress");
          sendSoundCloudCommand(scIframeRef.current, "addEventListener", "finish");
          sendSoundCloudCommand(scIframeRef.current, "addEventListener", "error");
          sendSoundCloudCommand(scIframeRef.current, "getDuration");
          applyVolume();
          syncPlayback(true);
        } else if (payload.method === "getDuration" && typeof payload.value === "number") {
          durationRef.current = payload.value / 1000;
          onProgress(playerTimeRef.current, durationRef.current);
        } else if (payload.method === "playProgress" && payload.value && typeof payload.value.currentPosition === "number") {
          playerTimeRef.current = payload.value.currentPosition / 1000;
          onProgress(playerTimeRef.current, durationRef.current);
        } else if (payload.method === "error") {
          onEmbedError(true);
        } else if (payload.method === "finish" && musicRef.current?.current && endedForIdRef.current !== musicRef.current.current.id) {
          endedForIdRef.current = musicRef.current.current.id;
          onEnded(musicRef.current.current.id);
        }
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [currentId, onEmbedError, onEnded, onProgress, provider]);

  useEffect(() => {
    applyVolume();
  }, [volume, muted, currentId, provider]);

  useEffect(() => {
    syncPlayback(false);
  }, [music?.playing, music?.positionSec, music?.updatedAt, currentId, provider]);

  useEffect(() => {
    if (!currentId) return;
    const timer = window.setInterval(() => {
      const state = musicRef.current;
      if (!state?.current) return;
      const expected = computeMusicPosition(state, getServerNowMs());
      const now = Date.now();
      const canDriftSeek = now - lastSeekAtRef.current >= SEEK_COOLDOWN_MS;
      if (provider === "audio" && audioRef.current) {
        const el = audioRef.current;
        const isLive = !Number.isFinite(el.duration) || el.duration <= 0 || el.duration > 86400;
        if (!isLive && state.playing && canDriftSeek && Math.abs(el.currentTime - expected) > DRIFT_THRESHOLD_SEC) {
          try {
            el.currentTime = expected;
            lastSeekAtRef.current = now;
          } catch {
            // ignore
          }
        }
        onProgress(el.currentTime || expected, Number.isFinite(el.duration) ? el.duration : 0);
        return;
      }
      if (!readyRef.current) {
        onProgress(expected, durationRef.current);
        return;
      }
      const isLive = durationRef.current > 86400;
      const canSeekPlayer = provider !== "youtube" || ytPlayerStateRef.current === 1;
      if (!isLive && state.playing && canSeekPlayer && canDriftSeek && Math.abs(playerTimeRef.current - expected) > DRIFT_THRESHOLD_SEC) {
        if (provider === "youtube") sendYouTubeCommand(ytIframeRef.current, "seekTo", [expected, true]);
        else if (provider === "soundcloud") sendSoundCloudCommand(scIframeRef.current, "seekTo", Math.round(expected * 1000));
        playerTimeRef.current = expected;
        lastSeekAtRef.current = now;
      }
      onProgress(playerTimeRef.current, durationRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [currentId, onProgress, provider]);

  if (!currentId) return null;

  if (provider === "audio" && sourceUrl) {
    return (
      <audio
        key={currentId}
        ref={audioRef}
        src={sourceUrl}
        preload="auto"
        onLoadedMetadata={() => {
          readyRef.current = true;
          onEmbedError(false);
          const el = audioRef.current;
          if (el && Number.isFinite(el.duration)) durationRef.current = el.duration;
          applyVolume();
          syncPlayback(true);
        }}
        onError={() => onEmbedError(true)}
        onEnded={() => {
          if (endedForIdRef.current === currentId) return;
          endedForIdRef.current = currentId;
          onEnded(currentId);
        }}
        className="hidden"
        aria-hidden="true"
      />
    );
  }

  if (provider === "soundcloud" && sourceUrl) {
    return (
      <iframe
        key={currentId}
        ref={scIframeRef}
        title="Kordon SoundCloud Player"
        src={buildSoundCloudEmbedUrl(sourceUrl)}
        allow="autoplay"
        referrerPolicy="strict-origin-when-cross-origin"
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-px w-px opacity-0"
        aria-hidden="true"
      />
    );
  }

  if (!videoId) return null;

  return (
    <iframe
      key={currentId}
      ref={ytIframeRef}
      title="Kordon Music Player"
      src={buildYouTubeEmbedUrl(videoId)}
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      onLoad={() => {
        const win = ytIframeRef.current?.contentWindow;
        if (!win) return;
        try {
          win.postMessage(JSON.stringify({ event: "listening", id: currentId }), "https://www.youtube.com");
        } catch {
          // ignore
        }
      }}
      className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-px w-px opacity-0"
      aria-hidden="true"
    />
  );
}
