use std::sync::{atomic::Ordering, Arc, Condvar, Mutex};
use std::thread::JoinHandle;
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
use crate::hdr_tonemap::tonemap_rgba16f_to_rgba8_scaled;

struct CapturedRawFrame {
    width: u32,
    height: u32,
    data: Vec<u8>,
}

struct MailboxState {
    latest: Option<CapturedRawFrame>,
    recycle: Option<Vec<u8>>,
    closed: bool,
}

pub(crate) struct FrameMailbox {
    state: Mutex<MailboxState>,
    notify: Condvar,
}

impl FrameMailbox {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(MailboxState {
                latest: None,
                recycle: None,
                closed: false,
            }),
            notify: Condvar::new(),
        })
    }

    fn take_recycle(&self) -> Vec<u8> {
        self.state
            .lock()
            .ok()
            .and_then(|mut s| s.recycle.take())
            .unwrap_or_default()
    }

    fn recycle_buffer(&self, mut buf: Vec<u8>) {
        if let Ok(mut s) = self.state.lock() {
            if !s.closed && s.recycle.is_none() {
                buf.clear();
                s.recycle = Some(buf);
            }
        }
    }

    fn push_latest(&self, frame: CapturedRawFrame) {
        if let Ok(mut s) = self.state.lock() {
            if s.closed {
                return;
            }
            if let Some(prev) = s.latest.replace(frame) {
                if s.recycle.is_none() {
                    let mut old = prev.data;
                    old.clear();
                    s.recycle = Some(old);
                }
            }
            self.notify.notify_one();
        }
    }

    fn try_pop_latest(&self) -> Option<CapturedRawFrame> {
        self.state.lock().ok().and_then(|mut s| s.latest.take())
    }

    fn pop_wait(&self) -> Option<CapturedRawFrame> {
        let guard = self.state.lock().ok()?;
        let mut s = self
            .notify
            .wait_while(guard, |st| st.latest.is_none() && !st.closed)
            .ok()?;
        if s.closed {
            return None;
        }
        s.latest.take()
    }

    fn close(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.closed = true;
            s.latest = None;
            s.recycle = None;
            self.notify.notify_all();
        }
    }

    fn is_closed(&self) -> bool {
        self.state.lock().map(|s| s.closed).unwrap_or(true)
    }
}

struct EncoderGuard {
    mailbox: Arc<FrameMailbox>,
    handle: Option<JoinHandle<()>>,
}

impl Drop for EncoderGuard {
    fn drop(&mut self) {
        self.mailbox.close();
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

#[derive(Clone)]
pub struct WgcFlags {
    pub control: Arc<CaptureControl>,
    pub max_width: u32,
    pub max_height: u32,
    pub frame_interval: Duration,
    pub hdr_white_scale: Option<f32>,
    pub on_frame: Channel<Response>,
}

#[derive(Clone)]
struct WgcHandlerFlags {
    control: Arc<CaptureControl>,
    frame_interval: Duration,
    hdr_enabled: bool,
    mailbox: Arc<FrameMailbox>,
}

struct WgcHandler {
    flags: WgcHandlerFlags,
    next_due: Option<Instant>,
    scratch: Vec<u8>,
}

impl GraphicsCaptureApiHandler for WgcHandler {
    type Flags = WgcHandlerFlags;
    type Error = String;

    fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
        Ok(Self {
            flags: ctx.flags,
            next_due: None,
            scratch: Vec::new(),
        })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut Frame,
        capture_control: InternalCaptureControl,
    ) -> Result<(), Self::Error> {
        if !self.flags.control.is_running()
            || self.flags.control.is_paused()
            || self.flags.mailbox.is_closed()
        {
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

        let buf = frame
            .buffer()
            .map_err(|e| format!("Failed to read WGC frame buffer: {e}"))?;
        let src_w = buf.width();
        let src_h = buf.height();
        let raw_slice = buf.as_nopadding_buffer(&mut self.scratch);
        if raw_slice.is_empty() {
            return Ok(());
        }
        let mut raw_buf = self.flags.mailbox.take_recycle();
        raw_buf.clear();
        raw_buf.extend_from_slice(raw_slice);

        self.next_due = Some(next_due);
        self.flags.mailbox.push_latest(CapturedRawFrame {
            width: src_w,
            height: src_h,
            data: raw_buf,
        });

        Ok(())
    }
}

fn run_encoder_loop(mailbox: Arc<FrameMailbox>, flags: WgcFlags) {
    let mut resizer = Resizer::new();
    let mut tonemap_scratch = Vec::new();
    let mut resize_scratch = Vec::new();
    let mut packet_buf = Vec::new();

    while let Some(mut frame) = mailbox.pop_wait() {
        while !flags.control.can_send_frame() {
            if !flags.control.is_running() || flags.control.is_paused() || mailbox.is_closed() {
                mailbox.recycle_buffer(frame.data);
                return;
            }
            std::thread::sleep(Duration::from_millis(2));
            if let Some(newer) = mailbox.try_pop_latest() {
                mailbox.recycle_buffer(frame.data);
                frame = newer;
            }
        }

        if !flags.control.is_running() || flags.control.is_paused() {
            mailbox.recycle_buffer(frame.data);
            continue;
        }

        let encoded = if let Some(white_scale) = flags.hdr_white_scale {
            if let Some((w, h)) = tonemap_rgba16f_to_rgba8_scaled(
                frame.width,
                frame.height,
                &frame.data,
                flags.max_width,
                flags.max_height,
                white_scale,
                &mut tonemap_scratch,
            ) {
                encode_rgba_to_i420_packet(w, h, &tonemap_scratch, &mut packet_buf)
            } else {
                false
            }
        } else if let Some((w, h, rgba_slice)) = downscale_rgba_into(
            frame.width,
            frame.height,
            &frame.data,
            flags.max_width,
            flags.max_height,
            &mut resizer,
            &mut resize_scratch,
        ) {
            encode_rgba_to_i420_packet(w, h, rgba_slice, &mut packet_buf)
        } else {
            false
        };

        mailbox.recycle_buffer(frame.data);

        if encoded {
            flags.control.increment_pending_acks();
            if flags.on_frame.send(Response::new(packet_buf.clone())).is_err() {
                flags.control.stop_running();
                break;
            }
        }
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
    flags: WgcHandlerFlags,
) -> Result<WgcSessionControl<WgcHandler, String>, GraphicsCaptureApiError<String>>
where
    T: TryInto<GraphicsCaptureItemType> + Clone + Send + 'static,
{
    let color_format = if flags.hdr_enabled {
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
    flags: WgcHandlerFlags,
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

/// Runs event-driven Windows Graphics Capture while unpaused; decouples `on_frame_arrived`
/// from CPU encoding/IPC via a single-slot latest-frame mailbox and dedicated encoder thread.
pub fn run_wgc_until_paused_or_stopped(
    source_id: u32,
    source_kind: &str,
    flags: WgcFlags,
) -> Result<(), String> {
    let ctrl = flags.control.clone();
    let mailbox = FrameMailbox::new();
    let encoder_mailbox = mailbox.clone();
    let handler_flags = WgcHandlerFlags {
        control: flags.control.clone(),
        frame_interval: flags.frame_interval,
        hdr_enabled: flags.hdr_white_scale.is_some(),
        mailbox: mailbox.clone(),
    };
    let encoder_handle = std::thread::Builder::new()
        .name("kordon-wgc-encoder".to_string())
        .spawn(move || run_encoder_loop(encoder_mailbox, flags))
        .map_err(|e| format!("Failed to spawn WGC encoder thread: {e}"))?;
    let _encoder_guard = EncoderGuard {
        mailbox,
        handle: Some(encoder_handle),
    };

    let session = launch_wgc_session(source_id, source_kind, handler_flags)?;

    // Wait cleanly on Condvar while session runs; stops immediately on pause/stop or window close.
    while ctrl.is_running() && !ctrl.is_paused() && !session.is_finished() {
        let _ = ctrl.wait_unpaused_timeout(Duration::from_millis(80));
    }

    let _ = session.stop();

    if ctrl.running_state().load(Ordering::Relaxed) && !ctrl.is_paused() {
        return Err("WGC session closed unexpectedly".to_string());
    }
    Ok(())
}
