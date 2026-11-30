use base64::Engine;
use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{
    FilterType as FirFilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};
use image::{imageops::FilterType, ImageBuffer, Rgba};
use serde::Serialize;
use std::io::Cursor;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Condvar, Mutex,
};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, Response};
use tauri::State;
use xcap::{Monitor, Window};

pub(crate) const MAX_IN_FLIGHT: u64 = 3;
const STALE_ACK_TIMEOUT_MS: u64 = 120;
static CAPTURE_ACTIVE: AtomicBool = AtomicBool::new(false);

/// Returns whether native screen/window capture is currently active and not stopped.
pub fn is_capture_active() -> bool {
    CAPTURE_ACTIVE.load(Ordering::Acquire)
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
    pending_acks: AtomicU64,
    last_send_ms: AtomicU64,
    created_at: Instant,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl CaptureControl {
    fn new() -> Self {
        Self {
            running: AtomicBool::new(true),
            paused: Mutex::new(true),
            wake: Condvar::new(),
            pending_acks: AtomicU64::new(0),
            last_send_ms: AtomicU64::new(0),
            created_at: Instant::now(),
            thread: Mutex::new(None),
        }
    }

    pub(crate) fn reset_pending_acks(&self) {
        self.pending_acks.store(0, Ordering::Release);
        self.last_send_ms.store(0, Ordering::Release);
    }

    fn set_paused(&self, paused: bool) {
        self.reset_pending_acks();
        if let Ok(mut g) = self.paused.lock() {
            *g = paused;
            self.wake.notify_all();
        }
    }

    fn stop_and_join(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.reset_pending_acks();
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

    pub(crate) fn is_paused(&self) -> bool {
        self.paused.lock().map(|g| *g).unwrap_or(false)
    }

    /// Checks in-flight frame budget; resets stale acks after 120ms so capture never locks at 0 FPS.
    pub(crate) fn can_send_frame(&self) -> bool {
        if self.pending_acks.load(Ordering::Acquire) < MAX_IN_FLIGHT {
            return true;
        }
        let last_ms = self.last_send_ms.load(Ordering::Acquire);
        let now_ms = self.created_at.elapsed().as_millis() as u64;
        if last_ms == 0 || now_ms.saturating_sub(last_ms) > STALE_ACK_TIMEOUT_MS {
            self.reset_pending_acks();
            return true;
        }
        false
    }

    pub(crate) fn increment_pending_acks(&self) {
        let now_ms = (self.created_at.elapsed().as_millis() as u64).max(1);
        self.last_send_ms.store(now_ms, Ordering::Release);
        self.pending_acks.fetch_add(1, Ordering::AcqRel);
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

pub(crate) fn compute_target_dims(src_w: u32, src_h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    if max_w > 0 && max_h > 0 {
        // Match orientation so portrait displays (e.g. 1080x1920) keep native 1080x1920 at 1080p
        let (bound_w, bound_h) = if src_h > src_w && max_w > max_h {
            (max_h, max_w)
        } else {
            (max_w, max_h)
        };
        if src_w > bound_w || src_h > bound_h {
            let scale_w = bound_w as f32 / src_w as f32;
            let scale_h = bound_h as f32 / src_h as f32;
            let scale = scale_w.min(scale_h);
            let dst_w = ((src_w as f32 * scale).round() as u32).max(2) & !1;
            let dst_h = ((src_h as f32 * scale).round() as u32).max(2) & !1;
            return (dst_w, dst_h);
        }
    }
    (src_w, src_h)
}

pub(crate) fn downscale_rgba_into<'a>(
    src_w: u32,
    src_h: u32,
    raw: &'a [u8],
    max_w: u32,
    max_h: u32,
    resizer: &mut Resizer,
    scratch: &'a mut Vec<u8>,
) -> Option<(u32, u32, &'a [u8])> {
    if src_w < 2 || src_h < 2 {
        return None;
    }
    let expected_len = (src_w as usize) * (src_h as usize) * 4;
    if raw.len() < expected_len {
        return None;
    }

    let (dst_w, dst_h) = compute_target_dims(src_w, src_h, max_w, max_h);
    if dst_w != src_w || dst_h != src_h {
        let dst_len = (dst_w as usize) * (dst_h as usize) * 4;
        scratch.resize(dst_len, 0);

        if let (Ok(src_img), Ok(mut dst_img)) = (
            ImageRef::new(src_w, src_h, &raw[..expected_len], PixelType::U8x4),
            Image::from_slice_u8(dst_w, dst_h, scratch.as_mut_slice(), PixelType::U8x4),
        ) {
            let opts = ResizeOptions::new()
                .resize_alg(ResizeAlg::Convolution(FirFilterType::Bilinear));
            if resizer.resize(&src_img, &mut dst_img, Some(&opts)).is_ok() {
                return Some((dst_w, dst_h, scratch.as_slice()));
            }
        }
        return None;
    }

    Some((src_w, src_h, &raw[..expected_len]))
}

/// Converts RGBA pixels into a Tauri IPC packet:
/// `[width: u32 LE, height: u32 LE, format: u32 LE (1 = I420), Y..., U..., V...]`.
/// Crops odd edge pixels by 1 so width and height are always even for I420.
pub(crate) fn encode_rgba_to_i420_packet(
    src_w: u32,
    src_h: u32,
    rgba: &[u8],
    out: &mut Vec<u8>,
) -> bool {
    let w = (src_w & !1) as usize;
    let h = (src_h & !1) as usize;
    if w < 2 || h < 2 {
        return false;
    }
    let stride = (src_w as usize) * 4;
    if rgba.len() < (src_h as usize) * stride {
        return false;
    }

    let y_size = w * h;
    let uv_w = w / 2;
    let uv_h = h / 2;
    let uv_size = uv_w * uv_h;
    let total = 12 + y_size + uv_size * 2;
    out.resize(total, 0);

    out[0..4].copy_from_slice(&(w as u32).to_le_bytes());
    out[4..8].copy_from_slice(&(h as u32).to_le_bytes());
    out[8..12].copy_from_slice(&1u32.to_le_bytes());

    let (y_plane, uv_planes) = out[12..].split_at_mut(y_size);
    let (u_plane, v_plane) = uv_planes.split_at_mut(uv_size);

    for row_pair in 0..uv_h {
        let y0_idx = row_pair * 2;
        let y1_idx = y0_idx + 1;
        let r0 = &rgba[y0_idx * stride..y0_idx * stride + w * 4];
        let r1 = &rgba[y1_idx * stride..y1_idx * stride + w * 4];
        let (y_row0, y_row1) = y_plane[y0_idx * w..(y1_idx + 1) * w].split_at_mut(w);
        let u_row = &mut u_plane[row_pair * uv_w..(row_pair + 1) * uv_w];
        let v_row = &mut v_plane[row_pair * uv_w..(row_pair + 1) * uv_w];

        for (((c0, c1), (y0, y1)), (u_dst, v_dst)) in r0
            .chunks_exact(8)
            .zip(r1.chunks_exact(8))
            .zip(y_row0.chunks_exact_mut(2).zip(y_row1.chunks_exact_mut(2)))
            .zip(u_row.iter_mut().zip(v_row.iter_mut()))
        {
            let (r00, g00, b00) = (c0[0] as i32, c0[1] as i32, c0[2] as i32);
            let (r01, g01, b01) = (c0[4] as i32, c0[5] as i32, c0[6] as i32);
            let (r10, g10, b10) = (c1[0] as i32, c1[1] as i32, c1[2] as i32);
            let (r11, g11, b11) = (c1[4] as i32, c1[5] as i32, c1[6] as i32);

            y0[0] = (((66 * r00 + 129 * g00 + 25 * b00 + 128) >> 8) + 16) as u8;
            y0[1] = (((66 * r01 + 129 * g01 + 25 * b01 + 128) >> 8) + 16) as u8;
            y1[0] = (((66 * r10 + 129 * g10 + 25 * b10 + 128) >> 8) + 16) as u8;
            y1[1] = (((66 * r11 + 129 * g11 + 25 * b11 + 128) >> 8) + 16) as u8;

            let r_sum = r00 + r01 + r10 + r11;
            let g_sum = g00 + g01 + g10 + g11;
            let b_sum = b00 + b01 + b10 + b11;

            *u_dst = (((-38 * r_sum - 74 * g_sum + 112 * b_sum + 512) >> 10) + 128) as u8;
            *v_dst = (((112 * r_sum - 94 * g_sum - 18 * b_sum + 512) >> 10) + 128) as u8;
        }
    }

    true
}

#[tauri::command]
pub fn start_native_capture(
    source_id: u32,
    source_kind: String,
    max_width: u32,
    max_height: u32,
    fps: u32,
    on_frame: Channel<Response>,
    state: State<'_, SharedCapture>,
) -> Result<(), String> {
    stop_native_capture_inner(&state);
    CAPTURE_ACTIVE.store(true, Ordering::Release);

    let control = Arc::new(CaptureControl::new());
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
                    frame_interval,
                    hdr_white_scale: crate::hdr_tonemap::detect_hdr_for_source(source_id, &source_kind),
                    on_frame: on_frame.clone(),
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

            if !thread_ctrl.can_send_frame() {
                std::thread::sleep(Duration::from_millis(4));
                continue;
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
                    if encode_rgba_to_i420_packet(w, h, rgba_slice, &mut packet_buf) {
                        thread_ctrl.increment_pending_acks();
                        if on_frame.send(Response::new(packet_buf.clone())).is_err() {
                            break;
                        }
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
        CAPTURE_ACTIVE.store(false, Ordering::Release);
    });

    if let Ok(mut guard) = control.thread.lock() {
        *guard = Some(handle);
    }
    if let Ok(mut guard) = state.lock() {
        *guard = Some(control);
    }

    Ok(())
}

#[tauri::command]
pub fn set_capture_paused(paused: bool, state: State<'_, SharedCapture>) {
    if let Ok(guard) = state.lock() {
        if let Some(ctrl) = guard.as_ref() {
            ctrl.set_paused(paused);
        }
    }
}

#[tauri::command]
pub fn ack_capture_frame(state: State<'_, SharedCapture>) {
    if let Ok(guard) = state.lock() {
        if let Some(ctrl) = guard.as_ref() {
            if let Ok(prev) =
                ctrl.pending_acks
                    .try_update(Ordering::AcqRel, Ordering::Acquire, |v| {
                        Some(v.saturating_sub(1))
                    })
            {
                if prev <= 1 {
                    ctrl.last_send_ms.store(0, Ordering::Release);
                }
            }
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
