pub(crate) use crate::capture_nv12::compute_target_dims;
use crate::capture_nv12::{downscale_rgba_into, encode_rgba_to_nv12_packet};
use crate::frame_transport::FrameTransportServer;
use base64::Engine;
use fast_image_resize::Resizer;
use image::{imageops::FilterType, ImageBuffer, Rgba};
use serde::Serialize;
use std::io::Cursor;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, Ordering},
    Arc, Condvar, Mutex,
};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::State;
use xcap::{Monitor, Window};

static CAPTURE_ACTIVE: AtomicBool = AtomicBool::new(false);
pub(crate) const DEFAULT_H264_BITRATE_BPS: u32 = 6_000_000;

/// Returns whether native screen/window capture is currently active and not stopped.
pub fn is_capture_active() -> bool {
    CAPTURE_ACTIVE.load(Ordering::Acquire)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureEndpointInfo {
    pub port: u16,
    pub token: String,
    pub codec: String,
    pub hardware: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSource {
    pub id: u32,
    pub kind: String,
    pub title: String,
    pub app_name: String,
    pub pid: Option<u32>,
    pub width: u32,
    pub height: u32,
    pub thumbnail_data_url: String,
}

pub struct CaptureControl {
    running: AtomicBool,
    paused: Mutex<bool>,
    wake: Condvar,
    created_at: Instant,
    transport: Arc<FrameTransportServer>,
    thread: Mutex<Option<JoinHandle<()>>>,
    keyframe_requested: AtomicBool,
    target_bitrate_bps: AtomicU32,
    gpu_h264_disabled: AtomicBool,
}

impl CaptureControl {
    fn new(transport: Arc<FrameTransportServer>) -> Self {
        Self {
            running: AtomicBool::new(true),
            paused: Mutex::new(true),
            wake: Condvar::new(),
            created_at: Instant::now(),
            transport,
            thread: Mutex::new(None),
            keyframe_requested: AtomicBool::new(false),
            target_bitrate_bps: AtomicU32::new(DEFAULT_H264_BITRATE_BPS),
            gpu_h264_disabled: AtomicBool::new(false),
        }
    }

    fn set_paused(&self, paused: bool) {
        if let Ok(mut g) = self.paused.lock() {
            *g = paused;
            self.wake.notify_all();
        }
    }

    fn stop_and_join(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.transport.stop();
        self.set_paused(false);
        if let Ok(mut guard) = self.thread.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }

    pub(crate) fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    pub(crate) fn running_state(&self) -> &AtomicBool {
        &self.running
    }

    pub(crate) fn stop_running(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.wake.notify_all();
    }

    pub(crate) fn elapsed_us(&self) -> u64 {
        self.created_at.elapsed().as_micros() as u64
    }

    pub(crate) fn is_paused(&self) -> bool {
        self.paused.lock().map(|g| *g).unwrap_or(false)
    }

    pub(crate) fn wait_while_paused(&self) {
        if let Ok(guard) = self.paused.lock() {
            drop(self.wake.wait_while(guard, |paused| {
                *paused && self.running.load(Ordering::Relaxed)
            }));
        }
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn wait_unpaused_timeout(&self, timeout: Duration) -> bool {
        if let Ok(guard) = self.paused.lock() {
            let (g, _) = self
                .wake
                .wait_timeout_while(guard, timeout, |paused| {
                    !*paused && self.running.load(Ordering::Relaxed)
                })
                .unwrap_or_else(|e| e.into_inner());
            return *g;
        }
        true
    }

    pub(crate) fn request_keyframe(&self) {
        self.keyframe_requested.store(true, Ordering::Release);
    }

    pub(crate) fn take_keyframe_request(&self) -> bool {
        self.keyframe_requested.swap(false, Ordering::AcqRel)
    }

    pub(crate) fn set_bitrate_bps(&self, bitrate_bps: u32) -> Result<(), String> {
        if bitrate_bps == 0 {
            return Err("Bitrate must be greater than zero".to_string());
        }
        self.target_bitrate_bps.store(bitrate_bps, Ordering::Release);
        Ok(())
    }

    pub(crate) fn current_bitrate_bps(&self) -> u32 {
        self.target_bitrate_bps.load(Ordering::Acquire)
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn is_gpu_h264_disabled(&self) -> bool {
        self.gpu_h264_disabled.load(Ordering::Acquire)
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn disable_gpu_h264(&self) {
        self.gpu_h264_disabled.store(true, Ordering::Release);
    }
}

pub(crate) fn resolve_capture_codec(
    prefer_h264: Option<bool>,
    hw_h264_available: bool,
) -> (&'static str, bool) {
    if prefer_h264.unwrap_or(false) && hw_h264_available {
        ("h264", true)
    } else {
        ("nv12", false)
    }
}

pub type SharedCapture = Arc<Mutex<Option<Arc<CaptureControl>>>>;

pub fn create_shared_capture() -> SharedCapture {
    Arc::new(Mutex::new(None))
}

fn encode_thumbnail_jpeg(width: u32, height: u32, raw_rgba: Vec<u8>) -> Option<String> {
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_raw(width, height, raw_rgba)?;
    let rgb = image::DynamicImage::ImageRgba8(img)
        .resize(480, 270, FilterType::CatmullRom)
        .to_rgb8();
    let mut buf = Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 86);
    encoder.encode_image(&rgb).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
    Some(format!("data:image/jpeg;base64,{b64}"))
}

#[tauri::command]
pub async fn list_capture_sources() -> Result<Vec<CaptureSource>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut results = Vec::new();

        if let Ok(monitors) = Monitor::all() {
            for (idx, mon) in monitors.into_iter().enumerate() {
                let id = mon.id().unwrap_or(idx as u32);
                let width = mon.width().unwrap_or(1920);
                let height = mon.height().unwrap_or(1080);
                let name = mon.name().unwrap_or_else(|_| format!("Screen {}", idx + 1));
                let thumb = mon
                    .capture_image()
                    .ok()
                    .and_then(|img| encode_thumbnail_jpeg(img.width(), img.height(), img.into_raw()))
                    .unwrap_or_default();

                results.push(CaptureSource {
                    id,
                    kind: "monitor".to_string(),
                    title: format!("Screen {} ({}x{})", idx + 1, width, height),
                    app_name: name,
                    pid: None,
                    width,
                    height,
                    thumbnail_data_url: thumb,
                });
            }
        }

        if let Ok(windows) = Window::all() {
            for win in windows {
                if win.is_minimized().unwrap_or(true) {
                    continue;
                }
                let width = win.width().unwrap_or(0);
                let height = win.height().unwrap_or(0);
                if width < 220 || height < 160 {
                    continue;
                }
                let title = win.title().unwrap_or_default();
                let trimmed = title.trim();
                if trimmed.is_empty()
                    || trimmed == "Kordon"
                    || trimmed == "Program Manager"
                    || trimmed == "Windows Input Experience"
                    || trimmed == "Settings"
                {
                    continue;
                }
                let id = match win.id() {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                let pid = win.pid().ok();
                let app_name = win.app_name().unwrap_or_else(|_| "Application".to_string());
                let thumb = win
                    .capture_image()
                    .ok()
                    .and_then(|img| encode_thumbnail_jpeg(img.width(), img.height(), img.into_raw()))
                    .unwrap_or_default();

                if thumb.is_empty() {
                    continue;
                }

                results.push(CaptureSource {
                    id,
                    kind: "window".to_string(),
                    title: trimmed.to_string(),
                    app_name,
                    pid,
                    width,
                    height,
                    thumbnail_data_url: thumb,
                });
            }
        }

        Ok(results)
    })
    .await
    .map_err(|e| format!("Failed to read capture sources: {e}"))?
}

#[tauri::command]
pub fn start_native_capture(
    source_id: u32,
    source_kind: String,
    max_width: u32,
    max_height: u32,
    fps: u32,
    prefer_h264: Option<bool>,
    state: State<'_, SharedCapture>,
) -> Result<CaptureEndpointInfo, String> {
    stop_native_capture_inner(&state);
    let transport = FrameTransportServer::start()?;
    #[cfg(target_os = "windows")]
    let hw_h264_available = if prefer_h264.unwrap_or(false) {
        crate::mf_h264::has_hardware_h264_encoder()
    } else {
        false
    };
    #[cfg(not(target_os = "windows"))]
    let hw_h264_available = false;

    let (codec, hardware) = resolve_capture_codec(prefer_h264, hw_h264_available);
    let use_h264 = codec == "h264";
    let endpoint = CaptureEndpointInfo {
        port: transport.port(),
        token: transport.token().to_string(),
        codec: codec.to_string(),
        hardware,
    };
    CAPTURE_ACTIVE.store(true, Ordering::Release);

    let control = Arc::new(CaptureControl::new(transport.clone()));
    let thread_ctrl = control.clone();
    let clamped_fps = fps.clamp(10, 60);
    let frame_interval = Duration::from_micros(1_000_000 / clamped_fps as u64);

    let handle = std::thread::spawn(move || {
        #[cfg(target_os = "windows")]
        let mut wgc_failures: u8 = 0;

        let mut cached_monitor: Option<Monitor> = None;
        let mut cached_window: Option<Window> = None;
        let mut resizer = Resizer::new();
        let mut resize_scratch = Vec::new();
        let mut packet_buf = Vec::new();

        while thread_ctrl.is_running() {
            if thread_ctrl.is_paused() {
                thread_ctrl.wait_while_paused();
                continue;
            }

            #[cfg(target_os = "windows")]
            if wgc_failures < 3 {
                let flags = crate::wgc_capture::WgcFlags {
                    control: thread_ctrl.clone(),
                    max_width,
                    max_height,
                    fps: clamped_fps,
                    frame_interval,
                    hdr_white_scale: crate::hdr_tonemap::detect_hdr_for_source(
                        source_id,
                        &source_kind,
                    ),
                    prefer_h264: use_h264,
                    transport: transport.clone(),
                };
                match crate::wgc_capture::run_wgc_until_paused_or_stopped(
                    source_id,
                    &source_kind,
                    flags,
                ) {
                    Ok(()) => {
                        wgc_failures = 0;
                        continue;
                    }
                    Err(_) => {
                        wgc_failures = wgc_failures.saturating_add(1);
                        std::thread::sleep(Duration::from_millis(60));
                    }
                }
            }

            let tick_start = Instant::now();
            let captured = if source_kind == "monitor" {
                if cached_monitor.is_none() {
                    cached_monitor = Monitor::all()
                        .ok()
                        .and_then(|list| list.into_iter().find(|m| m.id().ok() == Some(source_id)));
                }
                cached_monitor.as_ref().and_then(|m| m.capture_image().ok())
            } else {
                if cached_window.is_none() {
                    cached_window = Window::all()
                        .ok()
                        .and_then(|list| list.into_iter().find(|w| w.id().ok() == Some(source_id)));
                }
                cached_window.as_ref().and_then(|w| w.capture_image().ok())
            };

            if let Some(img) = captured {
                let timestamp_us = thread_ctrl.elapsed_us();
                let src_w = img.width();
                let src_h = img.height();
                let raw = img.into_raw();
                if let Some((w, h, rgba_slice)) = downscale_rgba_into(
                    src_w,
                    src_h,
                    &raw,
                    max_width,
                    max_height,
                    &mut resizer,
                    &mut resize_scratch,
                ) {
                    if encode_rgba_to_nv12_packet(w, h, rgba_slice, timestamp_us, &mut packet_buf)
                        && transport.send_binary_frame(&packet_buf).is_err()
                    {
                        break;
                    }
                }
            } else {
                // Invalidate handle so recreated/resized windows recover cleanly
                cached_monitor = None;
                cached_window = None;
                std::thread::sleep(Duration::from_millis(120));
            }

            let elapsed = tick_start.elapsed();
            if elapsed < frame_interval {
                std::thread::sleep(frame_interval - elapsed);
            }
        }
        transport.stop();
        CAPTURE_ACTIVE.store(false, Ordering::Release);
    });

    if let Ok(mut guard) = control.thread.lock() {
        *guard = Some(handle);
    }
    if let Ok(mut guard) = state.lock() {
        *guard = Some(control);
    }

    Ok(endpoint)
}

#[tauri::command]
pub fn set_capture_paused(paused: bool, state: State<'_, SharedCapture>) {
    if let Ok(guard) = state.lock() {
        if let Some(ctrl) = guard.as_ref() {
            ctrl.set_paused(paused);
        }
    }
}

pub fn stop_native_capture_inner(state: &SharedCapture) {
    CAPTURE_ACTIVE.store(false, Ordering::Release);
    let prev = state.lock().ok().and_then(|mut g| g.take());
    if let Some(ctrl) = prev {
        ctrl.stop_and_join();
    }
}

#[tauri::command]
pub fn stop_native_capture(state: State<'_, SharedCapture>) {
    stop_native_capture_inner(&state);
}

#[tauri::command]
pub fn request_capture_keyframe(state: State<'_, SharedCapture>) {
    if let Ok(guard) = state.lock() {
        if let Some(ctrl) = guard.as_ref() {
            ctrl.request_keyframe();
        }
    }
}

#[tauri::command]
pub fn set_capture_bitrate(
    bitrate_bps: u32,
    state: State<'_, SharedCapture>,
) -> Result<(), String> {
    if bitrate_bps == 0 {
        return Err("Bitrate must be greater than zero".to_string());
    }
    if let Ok(guard) = state.lock() {
        if let Some(ctrl) = guard.as_ref() {
            ctrl.set_bitrate_bps(bitrate_bps)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_capture_codec_defaults_to_nv12_and_requires_hw_for_h264() {
        assert_eq!(resolve_capture_codec(None, true), ("nv12", false));
        assert_eq!(resolve_capture_codec(Some(false), true), ("nv12", false));
        assert_eq!(resolve_capture_codec(Some(true), false), ("nv12", false));
        assert_eq!(resolve_capture_codec(Some(true), true), ("h264", true));
    }

    #[test]
    fn capture_control_tracks_keyframe_and_bitrate_updates() {
        let transport = FrameTransportServer::start().expect("transport start");
        let ctrl = CaptureControl::new(transport.clone());

        assert!(!ctrl.take_keyframe_request());
        ctrl.request_keyframe();
        assert!(ctrl.take_keyframe_request());
        assert!(!ctrl.take_keyframe_request());

        assert_eq!(ctrl.current_bitrate_bps(), DEFAULT_H264_BITRATE_BPS);
        assert!(ctrl.set_bitrate_bps(0).is_err());
        ctrl.set_bitrate_bps(4_500_000).expect("valid bitrate");
        assert_eq!(ctrl.current_bitrate_bps(), 4_500_000);

        transport.stop();
    }
}
