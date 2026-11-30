use std::sync::{atomic::Ordering, Arc};
use std::time::{Duration, Instant};

use fast_image_resize::Resizer;
use tauri::ipc::{Channel, Response};
use windows_capture::capture::{
    CaptureControl as WgcSessionControl, Context, GraphicsCaptureApiError,
    GraphicsCaptureApiHandler,
};
use windows_capture::frame::Frame;
use windows_capture::graphics_capture_api::{Error as WgcApiError, InternalCaptureControl};
use windows_capture::monitor::Monitor as WgcMonitor;
use windows_capture::settings::{
    ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings,
    GraphicsCaptureItemType, MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
};
use windows_capture::window::Window as WgcWindow;

use crate::capture::{downscale_rgba_into, encode_rgba_to_i420_packet, CaptureControl};
use crate::hdr_tonemap::tonemap_rgba16f_to_rgba8;

#[derive(Clone)]
pub struct WgcFlags {
    pub control: Arc<CaptureControl>,
    pub max_width: u32,
    pub max_height: u32,
    pub frame_interval: Duration,
    pub hdr_white_scale: Option<f32>,
    pub on_frame: Channel<Response>,
}

struct WgcHandler {
    flags: WgcFlags,
    next_due: Option<Instant>,
    resizer: Resizer,
    scratch: Vec<u8>,
    tonemap_scratch: Vec<u8>,
    resize_scratch: Vec<u8>,
    packet_buf: Vec<u8>,
}

impl GraphicsCaptureApiHandler for WgcHandler {
    type Flags = WgcFlags;
    type Error = String;

    fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
        Ok(Self {
            flags: ctx.flags,
            next_due: None,
            resizer: Resizer::new(),
            scratch: Vec::new(),
            tonemap_scratch: Vec::new(),
            resize_scratch: Vec::new(),
            packet_buf: Vec::new(),
        })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut Frame,
        capture_control: InternalCaptureControl,
    ) -> Result<(), Self::Error> {
        if !self.flags.control.is_running() || self.flags.control.is_paused() {
            capture_control.stop();
            return Ok(());
        }

        let now = Instant::now();
        let next_due = match self.next_due {
            Some(due) => {
                if now + Duration::from_millis(2) < due {
                    return Ok(());
                }
                let advanced = due + self.flags.frame_interval;
                if advanced < now {
                    now + self.flags.frame_interval
                } else {
                    advanced
                }
            }
            None => now + self.flags.frame_interval,
        };
        if self.flags.control.pending_acks() >= 2 {
            return Ok(());
        }

        let buf = frame
            .buffer()
            .map_err(|e| format!("Failed to read WGC frame buffer: {e}"))?;
        let src_w = buf.width();
        let src_h = buf.height();
        let raw_slice = buf.as_nopadding_buffer(&mut self.scratch);
        if raw_slice.is_empty() {
            return Ok(());
        }

        let rgba_input: &[u8] = if let Some(white_scale) = self.flags.hdr_white_scale {
            if !tonemap_rgba16f_to_rgba8(raw_slice, white_scale, &mut self.tonemap_scratch) {
                return Ok(());
            }
            &self.tonemap_scratch
        } else {
            raw_slice
        };

        let Some((w, h, rgba_slice)) = downscale_rgba_into(
            src_w,
            src_h,
            rgba_input,
            self.flags.max_width,
            self.flags.max_height,
            &mut self.resizer,
            &mut self.resize_scratch,
        ) else {
            return Ok(());
        };

        if !encode_rgba_to_i420_packet(w, h, rgba_slice, &mut self.packet_buf) {
            return Ok(());
        }

        // Lock frame cadence to target interval without OS scheduling drift
        self.next_due = Some(next_due);
        self.flags.control.increment_pending_acks();
        if self
            .flags
            .on_frame
            .send(Response::new(self.packet_buf.clone()))
            .is_err()
        {
            self.flags.control.stop_running();
            capture_control.stop();
            return Ok(());
        }

        Ok(())
    }
}

fn find_wgc_monitor(source_id: u32) -> Result<WgcMonitor, String> {
    let monitors = WgcMonitor::enumerate().map_err(|e| format!("WGC monitor enumeration error: {e}"))?;
    monitors
        .into_iter()
        .find(|m| (m.as_raw_hmonitor() as usize as u32) == source_id)
        .ok_or_else(|| format!("WGC monitor not found: {source_id}"))
}

fn find_wgc_window(source_id: u32) -> Result<WgcWindow, String> {
    if let Ok(windows) = WgcWindow::enumerate() {
        if let Some(found) = windows
            .into_iter()
            .find(|w| (w.as_raw_hwnd() as usize as u32) == source_id)
        {
            return Ok(found);
        }
    }
    let raw = WgcWindow::from_raw_hwnd(source_id as usize as *mut std::ffi::c_void);
    if raw.is_valid() {
        return Ok(raw);
    }
    Err(format!("WGC window not found or invalid: {source_id}"))
}

fn start_with_border<T>(
    item: T,
    border: DrawBorderSettings,
    flags: WgcFlags,
) -> Result<WgcSessionControl<WgcHandler, String>, GraphicsCaptureApiError<String>>
where
    T: TryInto<GraphicsCaptureItemType> + Clone + Send + 'static,
{
    let color_format = if flags.hdr_white_scale.is_some() {
        ColorFormat::Rgba16F
    } else {
        ColorFormat::Rgba8
    };
    let settings = Settings::new(
        item,
        CursorCaptureSettings::Default,
        border,
        SecondaryWindowSettings::Default,
        MinimumUpdateIntervalSettings::Default,
        DirtyRegionSettings::Default,
        color_format,
        flags,
    );
    WgcHandler::start_free_threaded(settings)
}

fn launch_wgc_session(
    source_id: u32,
    source_kind: &str,
    flags: WgcFlags,
) -> Result<WgcSessionControl<WgcHandler, String>, String> {
    if source_kind == "monitor" {
        let mon = find_wgc_monitor(source_id)?;
        match start_with_border(mon, DrawBorderSettings::WithoutBorder, flags.clone()) {
            Ok(ctrl) => Ok(ctrl),
            Err(GraphicsCaptureApiError::GraphicsCaptureApiError(
                WgcApiError::BorderConfigUnsupported,
            )) => start_with_border(mon, DrawBorderSettings::Default, flags)
                .map_err(|e| format!("Failed to start WGC monitor capture: {e}")),
            Err(e) => Err(format!("Failed to start WGC monitor capture: {e}")),
        }
    } else {
        let win = find_wgc_window(source_id)?;
        match start_with_border(win, DrawBorderSettings::WithoutBorder, flags.clone()) {
            Ok(ctrl) => Ok(ctrl),
            Err(GraphicsCaptureApiError::GraphicsCaptureApiError(
                WgcApiError::BorderConfigUnsupported,
            )) => start_with_border(win, DrawBorderSettings::Default, flags)
                .map_err(|e| format!("Failed to start WGC window capture: {e}")),
            Err(e) => Err(format!("Failed to start WGC window capture: {e}")),
        }
    }
}

/// Runs event-driven Windows Graphics Capture while unpaused; returns `Ok(true)` if handled cleanly
/// (paused or stopped), or `Err(...)` if WGC is unsupported/failed so caller can fall back to xcap.
pub fn run_wgc_until_paused_or_stopped(
    source_id: u32,
    source_kind: &str,
    flags: WgcFlags,
) -> Result<(), String> {
    let ctrl = flags.control.clone();
    let session = launch_wgc_session(source_id, source_kind, flags)?;

    // Wait cleanly on Condvar while session runs; stops immediately on pause/stop or window close.
    while ctrl.is_running() && !ctrl.is_paused() && !session.is_finished() {
        let _ = ctrl.wait_unpaused_timeout(Duration::from_millis(80));
    }

    let _ = session.stop();

    // Verify no stale paused/running flags keep pending_acks stuck after session closes
    if ctrl.running_state().load(Ordering::Relaxed) && !ctrl.is_paused() {
        // Window may have been closed/recreated; caller decides fallback or retry
        return Err("WGC session closed unexpectedly".to_string());
    }
    Ok(())
}
