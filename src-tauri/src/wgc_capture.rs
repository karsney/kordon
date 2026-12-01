use std::sync::{atomic::Ordering, Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use fast_image_resize::Resizer;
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

use crate::capture::CaptureControl;
use crate::capture_nv12::{compute_target_dims, downscale_rgba_into, encode_rgba_to_nv12_packet};
use crate::d3d11_video::{round_even_dim, D3D11Nv12Converter};
use crate::frame_transport::FrameTransportServer;
use crate::hdr_tonemap::tonemap_rgba16f_to_rgba8_scaled;
use crate::mf_h264::MfH264Encoder;
use crate::video_encoder::{encode_h264_wire_packet, VideoEncoderBackend, VideoEncoderConfig};

struct CapturedRawFrame {
    width: u32,
    height: u32,
    timestamp_us: u64,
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

struct GpuH264Pipeline {
    converter: D3D11Nv12Converter,
    encoder: MfH264Encoder,
    dst_w: u32,
    dst_h: u32,
    bitrate_bps: u32,
}

// Safety: Owned exclusively by `WgcHandler` and accessed under its `&mut self` lock;
// D3D11 device is multithread-protected by `MfH264Encoder` and COM runs in MTA.
unsafe impl Send for GpuH264Pipeline {}

impl GpuH264Pipeline {
    fn create(
        frame: &Frame,
        src_w: u32,
        src_h: u32,
        dst_w: u32,
        dst_h: u32,
        fps: u32,
        bitrate_bps: u32,
    ) -> Result<Self, String> {
        let device = frame.device().clone();
        let converter = D3D11Nv12Converter::new(device.clone(), src_w, src_h, dst_w, dst_h)?;
        let (out_w, out_h) = converter.output_dims();
        let encoder = MfH264Encoder::new(
            device,
            VideoEncoderConfig {
                width: out_w,
                height: out_h,
                fps,
                bitrate_bps,
            },
        )?;
        Ok(Self {
            converter,
            encoder,
            dst_w: out_w,
            dst_h: out_h,
            bitrate_bps,
        })
    }
}

#[derive(Clone)]
pub struct WgcFlags {
    pub control: Arc<CaptureControl>,
    pub max_width: u32,
    pub max_height: u32,
    pub fps: u32,
    pub frame_interval: Duration,
    pub hdr_white_scale: Option<f32>,
    pub prefer_h264: bool,
    pub transport: Arc<FrameTransportServer>,
}

#[derive(Clone)]
struct WgcHandlerFlags {
    control: Arc<CaptureControl>,
    max_width: u32,
    max_height: u32,
    fps: u32,
    frame_interval: Duration,
    hdr_enabled: bool,
    prefer_h264: bool,
    transport: Arc<FrameTransportServer>,
    mailbox: Arc<FrameMailbox>,
}

struct WgcHandler {
    flags: WgcHandlerFlags,
    next_due: Option<Instant>,
    gpu_pipeline: Option<GpuH264Pipeline>,
    gpu_failed: bool,
    wire_buf: Vec<u8>,
}

impl WgcHandler {
    fn try_encode_gpu_h264(
        &mut self,
        frame: &Frame,
        timestamp_us: u64,
    ) -> Result<bool, String> {
        let src_w = frame.width();
        let src_h = frame.height();
        let (target_w, target_h) =
            compute_target_dims(src_w, src_h, self.flags.max_width, self.flags.max_height);
        let (dst_w, dst_h) = (round_even_dim(target_w), round_even_dim(target_h));
        let desired_bitrate = self.flags.control.current_bitrate_bps();

        let needs_recreate = match &self.gpu_pipeline {
            Some(p) => p.dst_w != dst_w || p.dst_h != dst_h,
            None => true,
        };
        if needs_recreate {
            self.gpu_pipeline = None;
            self.gpu_pipeline = Some(GpuH264Pipeline::create(
                frame,
                src_w,
                src_h,
                dst_w,
                dst_h,
                self.flags.fps,
                desired_bitrate,
            )?);
        }

        let pipeline = self.gpu_pipeline.as_mut().expect("pipeline initialized");
        if self.flags.control.take_keyframe_request() {
            pipeline.encoder.request_keyframe();
        }
        if desired_bitrate != pipeline.bitrate_bps
            && pipeline.encoder.update_bitrate(desired_bitrate).is_ok()
        {
            pipeline.bitrate_bps = desired_bitrate;
        }

        let nv12_tex = pipeline
            .converter
            .convert_bgra_to_nv12(frame.as_raw_texture(), src_w, src_h)?;
        let ts_100ns = (timestamp_us as i64).saturating_mul(10);
        let dur_100ns = (self.flags.frame_interval.as_micros() as i64).saturating_mul(10);
        let packets = pipeline
            .encoder
            .encode_nv12_texture(nv12_tex, ts_100ns, dur_100ns)?;

        for pkt in packets {
            encode_h264_wire_packet(&pkt, &mut self.wire_buf);
            if self.flags.transport.send_binary_frame(&self.wire_buf).is_err() {
                self.flags.control.stop_running();
                return Ok(true);
            }
        }
        Ok(false)
    }
}

impl GraphicsCaptureApiHandler for WgcHandler {
    type Flags = WgcHandlerFlags;
    type Error = String;

    fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
        let gpu_failed = ctx.flags.control.is_gpu_h264_disabled();
        Ok(Self {
            flags: ctx.flags,
            next_due: None,
            gpu_pipeline: None,
            gpu_failed,
            wire_buf: Vec::new(),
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
                if now.saturating_duration_since(advanced) >= self.flags.frame_interval {
                    now + self.flags.frame_interval
                } else {
                    advanced
                }
            }
            None => now + self.flags.frame_interval,
        };

        let timestamp_us = self.flags.control.elapsed_us();

        if self.flags.prefer_h264 && !self.gpu_failed {
            match self.try_encode_gpu_h264(frame, timestamp_us) {
                Ok(stopped) => {
                    if stopped {
                        capture_control.stop();
                    }
                    self.next_due = Some(next_due);
                    return Ok(());
                }
                Err(_) => {
                    // Automatically fall back to CPU NV12 path if GPU VideoProcessor/MFT fails.
                    self.gpu_pipeline = None;
                    self.gpu_failed = true;
                    self.flags.control.disable_gpu_h264();
                }
            }
        }

        let buf = frame
            .buffer()
            .map_err(|e| format!("Failed to read WGC frame buffer: {e}"))?;
        let src_w = buf.width();
        let src_h = buf.height();
        let mut raw_buf = self.flags.mailbox.take_recycle();
        raw_buf.clear();
        if buf.has_padding() {
            let copied_len = buf.as_nopadding_buffer(&mut raw_buf).len();
            raw_buf.truncate(copied_len);
        } else {
            let mut unused = Vec::new();
            let raw_slice = buf.as_nopadding_buffer(&mut unused);
            raw_buf.extend_from_slice(raw_slice);
        }
        if raw_buf.is_empty() {
            self.flags.mailbox.recycle_buffer(raw_buf);
            return Ok(());
        }

        self.next_due = Some(next_due);
        self.flags.mailbox.push_latest(CapturedRawFrame {
            width: src_w,
            height: src_h,
            timestamp_us,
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

    while let Some(frame) = mailbox.pop_wait() {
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
                encode_rgba_to_nv12_packet(w, h, &tonemap_scratch, frame.timestamp_us, &mut packet_buf)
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
            encode_rgba_to_nv12_packet(w, h, rgba_slice, frame.timestamp_us, &mut packet_buf)
        } else {
            false
        };

        mailbox.recycle_buffer(frame.data);

        if encoded && flags.transport.send_binary_frame(&packet_buf).is_err() {
            flags.control.stop_running();
            break;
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

fn start_with_settings<T>(
    item: T,
    border: DrawBorderSettings,
    min_interval: MinimumUpdateIntervalSettings,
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
        min_interval,
        DirtyRegionSettings::Default,
        color_format,
        flags,
    );
    WgcHandler::start_free_threaded(settings)
}

fn start_wgc_item<T>(
    item: T,
    kind_label: &str,
    flags: WgcHandlerFlags,
) -> Result<WgcSessionControl<WgcHandler, String>, String>
where
    T: TryInto<GraphicsCaptureItemType> + Clone + Send + 'static,
{
    let mut border = DrawBorderSettings::WithoutBorder;
    let mut min_interval = MinimumUpdateIntervalSettings::Custom(Duration::from_millis(1));
    loop {
        match start_with_settings(item.clone(), border, min_interval, flags.clone()) {
            Ok(ctrl) => return Ok(ctrl),
            Err(GraphicsCaptureApiError::GraphicsCaptureApiError(
                WgcApiError::BorderConfigUnsupported,
            )) if border != DrawBorderSettings::Default => {
                border = DrawBorderSettings::Default;
            }
            Err(GraphicsCaptureApiError::GraphicsCaptureApiError(
                WgcApiError::MinimumUpdateIntervalUnsupported,
            )) if min_interval != MinimumUpdateIntervalSettings::Default => {
                min_interval = MinimumUpdateIntervalSettings::Default;
            }
            Err(e) => return Err(format!("Failed to start WGC {kind_label} capture: {e}")),
        }
    }
}

fn launch_wgc_session(
    source_id: u32,
    source_kind: &str,
    flags: WgcHandlerFlags,
) -> Result<WgcSessionControl<WgcHandler, String>, String> {
    if source_kind == "monitor" {
        let mon = find_wgc_monitor(source_id)?;
        start_wgc_item(mon, "monitor", flags)
    } else {
        let win = find_wgc_window(source_id)?;
        start_wgc_item(win, "window", flags)
    }
}

/// Runs event-driven Windows Graphics Capture while unpaused; uses zero-copy GPU H.264 when
/// `prefer_h264` is enabled and available, falling back automatically to CPU NV12 on failure.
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
        max_width: flags.max_width,
        max_height: flags.max_height,
        fps: flags.fps,
        frame_interval: flags.frame_interval,
        hdr_enabled: flags.hdr_white_scale.is_some(),
        prefer_h264: flags.prefer_h264,
        transport: flags.transport.clone(),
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
