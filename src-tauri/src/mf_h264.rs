//! Windows Media Foundation hardware H.264 encoder backend (NV12 D3D11 texture -> Annex B).

use std::mem::ManuallyDrop;

use windows::Win32::Graphics::Direct3D10::ID3D10Multithread;
use windows::Win32::Graphics::Direct3D11::{ID3D11Device, ID3D11Texture2D};
use windows::Win32::Media::MediaFoundation::{
    ICodecAPI, IMFDXGIDeviceManager, IMFMediaEventGenerator, IMFSample, IMFTransform,
    MFCreateDXGIDeviceManager, MFCreateMemoryBuffer, MFCreateSample,
    CODECAPI_AVEncVideoForceKeyFrame, METransformHaveOutput, METransformNeedInput,
    MFT_MESSAGE_COMMAND_FLUSH, MFT_MESSAGE_NOTIFY_END_OF_STREAM, MFT_OUTPUT_DATA_BUFFER,
    MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES, MFT_OUTPUT_STREAM_INFO,
    MFT_OUTPUT_STREAM_PROVIDES_SAMPLES, MF_EVENT_FLAG_NONE, MF_EVENT_FLAG_NO_WAIT,
    MF_E_NOTACCEPTING, MF_E_NO_EVENTS_AVAILABLE, MF_E_TRANSFORM_NEED_MORE_INPUT,
    MF_E_TRANSFORM_STREAM_CHANGE,
};
use windows_core::Interface;

use crate::mf_h264_config::{
    activate_hw_h264_mft, apply_codec_api_settings, build_dxgi_sample,
    enumerate_hw_h264_activates, extract_packet, extract_sequence_header,
    read_activate_friendly_name, set_codec_u32, update_bitrate as update_codec_bitrate,
    MfRuntimeGuard,
};
use crate::video_encoder::{
    AnnexBSpsPpsCache, EncodedVideoPacket, VideoEncoderBackend, VideoEncoderConfig,
    VideoEncoderStats,
};

/// Returns `true` if the system exposes at least one hardware H.264 MediaFoundation encoder.
pub fn has_hardware_h264_encoder() -> bool {
    let Ok(_mf) = MfRuntimeGuard::new() else {
        return false;
    };
    enumerate_hw_h264_activates()
        .map(|l| !l.is_empty())
        .unwrap_or(false)
}

/// Checks whether `bytes` contains a 3-byte (`00 00 01`) or 4-byte (`00 00 00 01`) Annex B start code.
pub fn contains_annex_b_start_code(bytes: &[u8]) -> bool {
    bytes.windows(3).any(|w| w == [0x00, 0x00, 0x01])
}

/// Hardware-accelerated Media Foundation H.264 encoder accepting GPU `NV12` textures.
pub struct MfH264Encoder {
    config: VideoEncoderConfig,
    backend_name: String,
    _device: ID3D11Device,
    _dxgi_mgr: IMFDXGIDeviceManager,
    transform: IMFTransform,
    event_gen: Option<IMFMediaEventGenerator>,
    codec_api: Option<ICodecAPI>,
    in_stream_id: u32,
    out_stream_id: u32,
    output_stream_info: MFT_OUTPUT_STREAM_INFO,
    pending_need_input: u32,
    in_flight_frames: u32,
    pending_keyframe: bool,
    param_cache: AnnexBSpsPpsCache,
    _mf_guard: MfRuntimeGuard,
}

// Safety: D3D11 device is marked multithread-protected via `ID3D10Multithread`, COM is MTA,
// and `MfH264Encoder` is only accessed via exclusive `&mut self`.
unsafe impl Send for MfH264Encoder {}

impl MfH264Encoder {
    pub fn new(device: ID3D11Device, config: VideoEncoderConfig) -> Result<Self, String> {
        if config.width < 2
            || config.height < 2
            || (config.width & 1) != 0
            || (config.height & 1) != 0
            || config.bitrate_bps == 0
        {
            return Err(format!(
                "Invalid MfH264Encoder config: {}x{} @ {}bps",
                config.width, config.height, config.bitrate_bps
            ));
        }

        let mf_guard = MfRuntimeGuard::new()?;
        if let Ok(mt) = device.cast::<ID3D10Multithread>() {
            unsafe {
                let _ = mt.SetMultithreadProtected(true);
            }
        }

        let mut reset_token = 0u32;
        let mut dxgi_mgr: Option<IMFDXGIDeviceManager> = None;
        unsafe { MFCreateDXGIDeviceManager(&mut reset_token, &mut dxgi_mgr) }
            .map_err(|e| format!("MFCreateDXGIDeviceManager failed: {e}"))?;
        let dxgi_mgr = dxgi_mgr.ok_or_else(|| "DXGI device manager is null".to_string())?;
        unsafe { dxgi_mgr.ResetDevice(&device, reset_token) }
            .map_err(|e| format!("IMFDXGIDeviceManager::ResetDevice failed: {e}"))?;

        let activates = enumerate_hw_h264_activates()?;
        if activates.is_empty() {
            return Err("No hardware H264 encoder found".to_string());
        }

        let mut last_err = String::from("No hardware H264 encoder initialized");
        for act in &activates {
            let name = read_activate_friendly_name(act);
            match activate_hw_h264_mft(act, &dxgi_mgr, config) {
                Ok(mft) => {
                    let seq = extract_sequence_header(&mft.transform, mft.out_stream_id);
                    let param_cache = AnnexBSpsPpsCache::from_annex_b(seq.as_deref());
                    return Ok(Self {
                        config,
                        backend_name: name,
                        _device: device,
                        _dxgi_mgr: dxgi_mgr,
                        transform: mft.transform,
                        event_gen: mft.event_gen,
                        codec_api: mft.codec_api,
                        in_stream_id: mft.in_stream_id,
                        out_stream_id: mft.out_stream_id,
                        output_stream_info: mft.output_stream_info,
                        pending_need_input: 0,
                        in_flight_frames: 0,
                        pending_keyframe: false,
                        param_cache,
                        _mf_guard: mf_guard,
                    });
                }
                Err(err) => {
                    last_err = format!("{name}: {err}");
                    unsafe {
                        let _ = act.ShutdownObject();
                    }
                }
            }
        }

        Err(format!("Failed to initialize hardware H264 encoder: {last_err}"))
    }

    pub fn encode_nv12_texture(
        &mut self,
        nv12_tex: &ID3D11Texture2D,
        ts_100ns: i64,
        duration_100ns: i64,
    ) -> Result<Vec<EncodedVideoPacket>, String> {
        let sample = build_dxgi_sample(nv12_tex, ts_100ns, duration_100ns)?;
        if self.pending_keyframe {
            self.pending_keyframe = false;
            if let Some(codec) = &self.codec_api {
                let _ = set_codec_u32(codec, &CODECAPI_AVEncVideoForceKeyFrame, 1);
            }
        }

        let mut packets = Vec::new();
        if self.event_gen.is_some() {
            self.encode_async(&sample, ts_100ns, &mut packets)?;
        } else {
            self.encode_sync(&sample, ts_100ns, &mut packets)?;
        }
        Ok(packets)
    }

    fn encode_async(
        &mut self,
        sample: &IMFSample,
        fallback_ts_100ns: i64,
        packets: &mut Vec<EncodedVideoPacket>,
    ) -> Result<(), String> {
        while self.pump_one_event(true, fallback_ts_100ns, packets)? {}
        while self.pending_need_input == 0 {
            self.pump_one_event(false, fallback_ts_100ns, packets)?;
        }

        unsafe { self.transform.ProcessInput(self.in_stream_id, sample, 0) }
            .map_err(|e| format!("Async ProcessInput failed: {e}"))?;
        self.pending_need_input -= 1;
        self.in_flight_frames += 1;

        while self.pump_one_event(true, fallback_ts_100ns, packets)? {}
        if self.in_flight_frames >= 3 {
            let before = packets.len();
            while self.in_flight_frames >= 3 && packets.len() == before {
                self.pump_one_event(false, fallback_ts_100ns, packets)?;
            }
            while self.pump_one_event(true, fallback_ts_100ns, packets)? {}
        }
        Ok(())
    }

    fn pump_one_event(
        &mut self,
        no_wait: bool,
        fallback_ts_100ns: i64,
        packets: &mut Vec<EncodedVideoPacket>,
    ) -> Result<bool, String> {
        let Some(gen) = &self.event_gen else {
            return Ok(false);
        };
        let flag = if no_wait {
            MF_EVENT_FLAG_NO_WAIT
        } else {
            MF_EVENT_FLAG_NONE
        };
        let event = match unsafe { gen.GetEvent(flag) } {
            Ok(ev) => ev,
            Err(e) if no_wait && e.code() == MF_E_NO_EVENTS_AVAILABLE => return Ok(false),
            Err(e) => return Err(format!("IMFMediaEventGenerator::GetEvent failed: {e}")),
        };
        let ev_type = unsafe { event.GetType() }.map_err(|e| format!("GetType failed: {e}"))?;
        if ev_type == METransformNeedInput.0 as u32 {
            self.pending_need_input += 1;
        } else if ev_type == METransformHaveOutput.0 as u32 {
            if let Some(pkt) = self.drain_one_output(fallback_ts_100ns)? {
                packets.push(pkt);
                self.in_flight_frames = self.in_flight_frames.saturating_sub(1);
            }
        }
        Ok(true)
    }

    fn encode_sync(
        &mut self,
        sample: &IMFSample,
        fallback_ts_100ns: i64,
        packets: &mut Vec<EncodedVideoPacket>,
    ) -> Result<(), String> {
        loop {
            match unsafe { self.transform.ProcessInput(self.in_stream_id, sample, 0) } {
                Ok(()) => break,
                Err(e) if e.code() == MF_E_NOTACCEPTING => {
                    while let Some(pkt) = self.drain_one_output(fallback_ts_100ns)? {
                        packets.push(pkt);
                    }
                }
                Err(e) => return Err(format!("Sync ProcessInput failed: {e}")),
            }
        }
        while let Some(pkt) = self.drain_one_output(fallback_ts_100ns)? {
            packets.push(pkt);
        }
        Ok(())
    }

    fn drain_one_output(&mut self, fallback_ts_100ns: i64) -> Result<Option<EncodedVideoPacket>, String> {
        let mft_provides = (self.output_stream_info.dwFlags
            & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32
                | MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES.0 as u32))
            != 0;

        loop {
            let sample_slot = if mft_provides {
                None
            } else {
                let s = unsafe { MFCreateSample() }
                    .map_err(|e| format!("MFCreateSample output failed: {e}"))?;
                let buf = unsafe { MFCreateMemoryBuffer(self.output_stream_info.cbSize.max(1 << 20)) }
                    .map_err(|e| format!("MFCreateMemoryBuffer failed: {e}"))?;
                unsafe { s.AddBuffer(&buf) }.map_err(|e| format!("AddBuffer output failed: {e}"))?;
                Some(s)
            };

            let mut buffers = [MFT_OUTPUT_DATA_BUFFER {
                dwStreamID: self.out_stream_id,
                pSample: ManuallyDrop::new(sample_slot),
                dwStatus: 0,
                pEvents: ManuallyDrop::new(None),
            }];
            let mut status = 0u32;
            let res = unsafe { self.transform.ProcessOutput(0, &mut buffers, &mut status) };

            let out_sample = unsafe { ManuallyDrop::take(&mut buffers[0].pSample) };
            let _events = unsafe { ManuallyDrop::take(&mut buffers[0].pEvents) };

            match res {
                Ok(()) => {
                    let Some(sample) = out_sample else { return Ok(None); };
                    let mut pkt = extract_packet(&sample, self.config, fallback_ts_100ns)?;
                    self.param_cache.normalize_packet(&mut pkt);
                    return Ok(Some(pkt));
                }
                Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(None),
                Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                    let avail = unsafe {
                        self.transform
                            .GetOutputAvailableType(self.out_stream_id, 0)
                    }
                    .map_err(|err| format!("GetOutputAvailableType after stream change: {err}"))?;
                    unsafe { self.transform.SetOutputType(self.out_stream_id, &avail, 0) }
                        .map_err(|err| format!("SetOutputType after stream change: {err}"))?;
                    self.output_stream_info =
                        unsafe { self.transform.GetOutputStreamInfo(self.out_stream_id) }
                            .map_err(|err| format!("GetOutputStreamInfo after stream change: {err}"))?;
                    if let Some(codec) = &self.codec_api {
                        apply_codec_api_settings(codec, self.config.fps, self.config.bitrate_bps);
                    }
                    if let Some(seq) = extract_sequence_header(&self.transform, self.out_stream_id) {
                        self.param_cache.seed_from_annex_b(&seq);
                    }
                }
                Err(e) => return Err(format!("ProcessOutput failed: {e}")),
            }
        }
    }
}

impl Drop for MfH264Encoder {
    fn drop(&mut self) {
        unsafe {
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
        }
    }
}

impl VideoEncoderBackend for MfH264Encoder {
    fn request_keyframe(&mut self) {
        self.pending_keyframe = true;
        if let Some(codec) = &self.codec_api {
            let _ = set_codec_u32(codec, &CODECAPI_AVEncVideoForceKeyFrame, 1);
        }
    }

    fn update_bitrate(&mut self, bitrate_bps: u32) -> Result<(), String> {
        if bitrate_bps == 0 {
            return Err("Bitrate must be greater than zero".to_string());
        }
        let codec = self.codec_api.as_ref().ok_or_else(|| "Encoder does not expose ICodecAPI".to_string())?;
        update_codec_bitrate(codec, bitrate_bps)?;
        self.config.bitrate_bps = bitrate_bps;
        Ok(())
    }

    fn stats(&self) -> VideoEncoderStats {
        VideoEncoderStats {
            hardware_accelerated: true,
            backend_name: self.backend_name.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::d3d11_video::D3D11Nv12Converter;
    use windows::Win32::Foundation::HMODULE;
    use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_FEATURE_LEVEL_11_0};
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_CREATE_DEVICE_VIDEO_SUPPORT, D3D11_SDK_VERSION,
        D3D11_SUBRESOURCE_DATA, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};

    fn create_hw_d3d11_device() -> ID3D11Device {
        let flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT;
        let levels = [D3D_FEATURE_LEVEL_11_0];
        let mut dev = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                flags,
                Some(&levels),
                D3D11_SDK_VERSION,
                Some(&mut dev),
                None,
                None,
            )
        }
        .expect("Hardware D3D11 device creation");
        dev.expect("D3D11Device should be non-null")
    }

    fn create_synthetic_bgra_frame(
        device: &ID3D11Device,
        w: u32,
        h: u32,
        frame_idx: u32,
    ) -> ID3D11Texture2D {
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        for y in 0..h {
            for x in 0..w {
                let off = ((y * w + x) * 4) as usize;
                pixels[off] = ((x + frame_idx * 17) & 0xFF) as u8;
                pixels[off + 1] = ((y + frame_idx * 9) & 0xFF) as u8;
                pixels[off + 2] = (((x ^ y) + frame_idx * 5) & 0xFF) as u8;
                pixels[off + 3] = 255;
            }
        }
        let desc = D3D11_TEXTURE2D_DESC {
            Width: w,
            Height: h,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
            CPUAccessFlags: 0,
            MiscFlags: 0,
        };
        let init = D3D11_SUBRESOURCE_DATA {
            pSysMem: pixels.as_ptr() as *const _,
            SysMemPitch: w * 4,
            SysMemSlicePitch: 0,
        };
        let mut tex = None;
        unsafe { device.CreateTexture2D(&desc, Some(&init), Some(&mut tex)) }.expect("BGRA texture");
        tex.unwrap()
    }

    #[test]
    fn annex_b_start_code_detector_handles_3_and_4_byte_prefixes() {
        assert!(contains_annex_b_start_code(&[0x00, 0x00, 0x00, 0x01, 0x67]));
        assert!(contains_annex_b_start_code(&[0xAA, 0x00, 0x00, 0x01, 0x65]));
        assert!(!contains_annex_b_start_code(&[0x00, 0x00, 0x02, 0x01]));
        assert!(!contains_annex_b_start_code(&[0x00, 0x00]));
    }

    #[test]
    fn rejects_invalid_encoder_config() {
        let device = create_hw_d3d11_device();
        let bad_dims = VideoEncoderConfig {
            width: 0,
            height: 720,
            fps: 60,
            bitrate_bps: 4_000_000,
        };
        assert!(MfH264Encoder::new(device.clone(), bad_dims)
            .err()
            .unwrap()
            .contains("Invalid"));

        let bad_bitrate = VideoEncoderConfig {
            width: 1280,
            height: 720,
            fps: 60,
            bitrate_bps: 0,
        };
        assert!(MfH264Encoder::new(device, bad_bitrate)
            .err()
            .unwrap()
            .contains("Invalid"));
    }

    #[test]
    fn gpu_hardware_h264_encodes_synthetic_1280x720_nv12_stream() {
        let device = create_hw_d3d11_device();
        if std::env::var_os("CI").is_some() && (!has_hardware_h264_encoder() || device.cast::<windows::Win32::Graphics::Direct3D11::ID3D11VideoDevice>().is_err()) {
            return;
        }
        let (w, h, fps) = (1280u32, 720u32, 60u32);
        let cfg = VideoEncoderConfig {
            width: w,
            height: h,
            fps,
            bitrate_bps: 6_000_000,
        };

        assert!(has_hardware_h264_encoder(), "expected hardware H264 encoder on machine");
        let mut conv = D3D11Nv12Converter::new(device.clone(), w, h, w, h).expect("NV12 converter");
        let mut encoder = MfH264Encoder::new(device.clone(), cfg).expect("MfH264Encoder init");
        let stats = encoder.stats();
        assert!(stats.hardware_accelerated);
        assert!(!stats.backend_name.trim().is_empty());

        let dur_100ns = 10_000_000i64 / fps as i64;
        let mut all_packets = Vec::new();
        for i in 0..12u32 {
            if i == 6 {
                encoder.update_bitrate(3_500_000).expect("update_bitrate");
                encoder.request_keyframe();
            }
            let bgra = create_synthetic_bgra_frame(&device, w, h, i);
            let nv12 = conv.convert_bgra_to_nv12(&bgra, w, h).expect("convert_bgra_to_nv12");
            let pkts = encoder
                .encode_nv12_texture(nv12, (i as i64) * dur_100ns, dur_100ns)
                .expect("encode_nv12_texture");
            all_packets.extend(pkts);
        }

        assert!(
            all_packets.len() >= 10,
            "expected >=10 encoded packets, got {}",
            all_packets.len()
        );
        assert!(all_packets[0].is_keyframe, "first packet must be keyframe");
        for (idx, pkt) in all_packets.iter().enumerate() {
            assert_eq!((pkt.width, pkt.height), (w, h));
            assert!(!pkt.data.is_empty(), "packet {idx} data empty");
            assert!(
                contains_annex_b_start_code(&pkt.data),
                "packet {idx} missing Annex B start code"
            );
        }

        let keyframe_count = all_packets.iter().filter(|p| p.is_keyframe).count();
        assert!(
            keyframe_count >= 2,
            "expected >=2 keyframes (initial + forced), got {keyframe_count}"
        );
        assert!(encoder.update_bitrate(0).is_err(), "zero bitrate must fail");

        let total_bytes: usize = all_packets.iter().map(|p| p.data.len()).sum();
        eprintln!(
            "[GPU H264 TEST] backend='{}', packets={}, keyframes={}, total_bytes={}, first_pkt_bytes={}",
            stats.backend_name,
            all_packets.len(),
            keyframe_count,
            total_bytes,
            all_packets[0].data.len()
        );
    }

    #[test]
    fn gpu_hardware_h264_1080p_120_frame_benchmark() {
        let device = create_hw_d3d11_device();
        if std::env::var_os("CI").is_some() && (!has_hardware_h264_encoder() || device.cast::<windows::Win32::Graphics::Direct3D11::ID3D11VideoDevice>().is_err()) {
            return;
        }
        let (w, h, fps) = (1920u32, 1080u32, 60u32);
        let cfg = VideoEncoderConfig { width: w, height: h, fps, bitrate_bps: 10_000_000 };
        let mut conv = D3D11Nv12Converter::new(device.clone(), w, h, w, h).expect("1080p converter");
        let mut encoder = MfH264Encoder::new(device.clone(), cfg).expect("1080p encoder");
        let bgra_ring: Vec<_> = (0..4u32).map(|i| create_synthetic_bgra_frame(&device, w, h, i)).collect();
        let dur_100ns = 10_000_000i64 / fps as i64;
        let mut all_packets = Vec::with_capacity(120);
        let start = std::time::Instant::now();
        for i in 0..120u32 {
            let nv12 = conv
                .convert_bgra_to_nv12_slot((i as usize) & 1, &bgra_ring[(i as usize) % 4], w, h)
                .expect("1080p blt");
            let pkts = encoder
                .encode_nv12_texture(&nv12, (i as i64) * dur_100ns, dur_100ns)
                .expect("1080p encode");
            all_packets.extend(pkts);
        }
        let elapsed = start.elapsed();
        let total_ms = elapsed.as_secs_f64() * 1000.0;
        let ms_per_frame = total_ms / 120.0;
        let actual_fps = 120.0 / elapsed.as_secs_f64();
        println!(
            "[GPU 1080p BENCH] backend='{}', frames=120, packets={}, total_ms={:.2}, ms_per_frame={:.2}, fps={:.2}",
            encoder.stats().backend_name, all_packets.len(), total_ms, ms_per_frame, actual_fps
        );
        assert!(all_packets.len() >= 115, "expected >=115 packets, got {}", all_packets.len());
        assert!(encoder.in_flight_frames <= 2, "pipeline depth must stay <= 2, got {}", encoder.in_flight_frames);
    }
}
