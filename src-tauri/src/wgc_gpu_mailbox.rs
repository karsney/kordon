//! Lock-free-style 2-slot GPU VRAM mailbox and dedicated H.264 encoder loop for WGC.

use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use windows::Win32::Graphics::Direct3D11::{ID3D11Device, ID3D11Texture2D};

use crate::mf_h264::MfH264Encoder;
use crate::video_encoder::{encode_h264_wire_packet, VideoEncoderBackend, VideoEncoderConfig};
use crate::wgc_capture::WgcFlags;

pub(crate) struct GpuFramePayload {
    pub(crate) device: ID3D11Device,
    pub(crate) texture: ID3D11Texture2D,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) timestamp_us: u64,
}

// Safety: D3D11 device has `ID3D10Multithread::SetMultithreadProtected(true)` enabled and COM runs in MTA.
unsafe impl Send for GpuFramePayload {}

pub(crate) struct GpuPendingFrame<T = GpuFramePayload> {
    pub(crate) slot: usize,
    pub(crate) payload: T,
}

struct GpuMailboxState<T> {
    pending: Option<GpuPendingFrame<T>>,
    free_slots: Vec<usize>,
    closed: bool,
}

/// 2-slot GPU VRAM mailbox: producer blits into a free (or displaced unread) slot and wakes encoder.
pub(crate) struct GpuMailbox<T> {
    state: Mutex<GpuMailboxState<T>>,
    notify: Condvar,
}

pub(crate) type GpuFrameMailbox = GpuMailbox<GpuFramePayload>;

impl<T> GpuMailbox<T> {
    pub(crate) fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(GpuMailboxState {
                pending: None,
                free_slots: vec![1, 0],
                closed: false,
            }),
            notify: Condvar::new(),
        })
    }

    pub(crate) fn acquire_slot(&self) -> Option<usize> {
        let mut s = self.state.lock().ok()?;
        if s.closed {
            return None;
        }
        if let Some(slot) = s.free_slots.pop() {
            return Some(slot);
        }
        s.pending.take().map(|stale| stale.slot)
    }

    pub(crate) fn release_slot(&self, slot: usize) {
        if slot >= 2 {
            return;
        }
        if let Ok(mut s) = self.state.lock() {
            if !s.closed && !s.free_slots.contains(&slot) {
                s.free_slots.push(slot);
            }
        }
    }

    pub(crate) fn push_latest(&self, frame: GpuPendingFrame<T>) {
        if let Ok(mut s) = self.state.lock() {
            if s.closed {
                return;
            }
            if let Some(prev) = s.pending.replace(frame) {
                if prev.slot < 2 && !s.free_slots.contains(&prev.slot) {
                    s.free_slots.push(prev.slot);
                }
            }
            self.notify.notify_one();
        }
    }

    pub(crate) fn pop_wait(&self) -> Option<GpuPendingFrame<T>> {
        let guard = self.state.lock().ok()?;
        let mut s = self
            .notify
            .wait_while(guard, |st| st.pending.is_none() && !st.closed)
            .ok()?;
        if s.closed {
            return None;
        }
        s.pending.take()
    }

    pub(crate) fn close(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.closed = true;
            s.pending = None;
            s.free_slots.clear();
            self.notify.notify_all();
        }
    }

    #[cfg(test)]
    pub(crate) fn is_closed(&self) -> bool {
        self.state.lock().map(|s| s.closed).unwrap_or(true)
    }
}

/// Allows 4ms DWM VSync arrival jitter at >=60 FPS so frames do not drop to ~33 FPS.
pub(crate) fn vsync_jitter_tolerance(fps: u32) -> Duration {
    if fps >= 60 {
        Duration::from_millis(4)
    } else {
        Duration::from_millis(2)
    }
}

fn encode_gpu_frame(
    payload: &GpuFramePayload,
    flags: &WgcFlags,
    dur_100ns: i64,
    encoder: &mut Option<MfH264Encoder>,
    enc_dims: &mut (u32, u32),
    enc_bitrate: &mut u32,
) -> Result<Vec<crate::video_encoder::EncodedVideoPacket>, String> {
    let desired_bitrate = flags.control.current_bitrate_bps();
    if encoder.is_none() || *enc_dims != (payload.width, payload.height) {
        *encoder = None;
        *encoder = Some(MfH264Encoder::new(
            payload.device.clone(),
            VideoEncoderConfig {
                width: payload.width,
                height: payload.height,
                fps: flags.fps,
                bitrate_bps: desired_bitrate,
            },
        )?);
        *enc_dims = (payload.width, payload.height);
        *enc_bitrate = desired_bitrate;
    }

    let enc = encoder.as_mut().expect("encoder initialized");
    if flags.control.take_keyframe_request() {
        enc.request_keyframe();
    }
    if desired_bitrate != *enc_bitrate && enc.update_bitrate(desired_bitrate).is_ok() {
        *enc_bitrate = desired_bitrate;
    }

    let ts_100ns = (payload.timestamp_us as i64).saturating_mul(10);
    enc.encode_nv12_texture(&payload.texture, ts_100ns, dur_100ns)
}

/// Runs on `kordon-wgc-encoder`: pops GPU NV12 textures, encodes via MF H.264, and sends wire packets.
pub(crate) fn run_gpu_h264_loop(mailbox: &Arc<GpuFrameMailbox>, flags: &WgcFlags) {
    let mut encoder: Option<MfH264Encoder> = None;
    let mut enc_dims = (0u32, 0u32);
    let mut enc_bitrate = flags.control.current_bitrate_bps();
    let mut wire_buf = Vec::new();
    let dur_100ns = (flags.frame_interval.as_micros() as i64).saturating_mul(10);

    while let Some(frame) = mailbox.pop_wait() {
        let slot = frame.slot;
        if !flags.control.is_running() || flags.control.is_paused() {
            mailbox.release_slot(slot);
            continue;
        }

        let encode_res = encode_gpu_frame(
            &frame.payload,
            flags,
            dur_100ns,
            &mut encoder,
            &mut enc_dims,
            &mut enc_bitrate,
        );
        // Drop COM texture reference and release VRAM slot immediately before network send.
        drop(frame);
        mailbox.release_slot(slot);

        let packets = match encode_res {
            Ok(pkts) => pkts,
            Err(_) => {
                flags.control.disable_gpu_h264();
                mailbox.close();
                return;
            }
        };

        for pkt in packets {
            encode_h264_wire_packet(&pkt, &mut wire_buf);
            if flags.transport.send_binary_frame(&wire_buf).is_err() {
                flags.control.stop_running();
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mailbox_reclaims_unread_slot_when_consumer_holds_other_slot() {
        let mb = GpuMailbox::<u32>::new();

        let s0 = mb.acquire_slot().expect("first slot");
        assert_eq!(s0, 0);
        mb.push_latest(GpuPendingFrame {
            slot: s0,
            payload: 10,
        });

        let consumed = mb.pop_wait().expect("consumer pops frame 10");
        assert_eq!(consumed.slot, 0);
        assert_eq!(consumed.payload, 10);

        let s1 = mb.acquire_slot().expect("second slot while slot 0 in use");
        assert_eq!(s1, 1);
        mb.push_latest(GpuPendingFrame {
            slot: s1,
            payload: 20,
        });

        // Consumer is still busy with slot 0; producer must reclaim unread slot 1 without blocking.
        let s1_reclaimed = mb.acquire_slot().expect("reclaims unread pending slot 1");
        assert_eq!(s1_reclaimed, 1);
        mb.push_latest(GpuPendingFrame {
            slot: s1_reclaimed,
            payload: 30,
        });

        mb.release_slot(consumed.slot);
        let next = mb.pop_wait().expect("consumer pops latest frame 30");
        assert_eq!(next.slot, 1);
        assert_eq!(next.payload, 30);

        let freed = mb.acquire_slot().expect("slot 0 freed back to ring");
        assert_eq!(freed, 0);
    }

    #[test]
    fn mailbox_close_wakes_waiting_consumer_with_none() {
        let mb = GpuMailbox::<u32>::new();
        let waiter = mb.clone();
        let handle = std::thread::spawn(move || waiter.pop_wait().is_none());
        std::thread::sleep(Duration::from_millis(10));
        mb.close();
        assert!(handle.join().expect("waiter joined"));
        assert!(mb.is_closed());
        assert!(mb.acquire_slot().is_none());
    }

    #[test]
    fn vsync_jitter_tolerance_is_4ms_at_60fps_and_2ms_below() {
        assert_eq!(vsync_jitter_tolerance(60), Duration::from_millis(4));
        assert_eq!(vsync_jitter_tolerance(120), Duration::from_millis(4));
        assert_eq!(vsync_jitter_tolerance(30), Duration::from_millis(2));
    }
}
