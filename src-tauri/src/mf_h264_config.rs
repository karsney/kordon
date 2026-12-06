//! COM / MediaFoundation attribute, media type, and CodecAPI helpers for `mf_h264`.

use std::mem::ManuallyDrop;
use std::slice;

use windows::Win32::Foundation::{E_NOTIMPL, RPC_E_CHANGED_MODE, VARIANT_FALSE, VARIANT_TRUE};
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Media::MediaFoundation::{
    eAVEncCommonRateControlMode_CBR, eAVEncCommonRateControlMode_PeakConstrainedVBR,
    eAVEncH264VProfile_Base, eAVEncH264VProfile_Main, ICodecAPI, IMFActivate,
    IMFDXGIDeviceManager, IMFMediaEventGenerator, IMFMediaType, IMFSample, IMFTransform,
    MFCreateDXGISurfaceBuffer, MFCreateMediaType, MFCreateSample, MFMediaType_Video, MFShutdown,
    MFStartup, MFTEnumEx, MFVideoFormat_H264, MFVideoFormat_NV12, MFVideoInterlace_Progressive,
    CODECAPI_AVEncCommonBufferSize, CODECAPI_AVEncCommonLowLatency,
    CODECAPI_AVEncCommonMaxBitRate, CODECAPI_AVEncCommonMeanBitRate,
    CODECAPI_AVEncCommonRateControlMode, CODECAPI_AVEncMPVDefaultBPictureCount,
    CODECAPI_AVEncMPVGOPSize, CODECAPI_AVLowLatencyMode, MFSampleExtension_CleanPoint,
    MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_ASYNCMFT, MFT_ENUM_FLAG_HARDWARE,
    MFT_ENUM_FLAG_SORTANDFILTER, MFT_FRIENDLY_NAME_Attribute, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,
    MFT_MESSAGE_NOTIFY_START_OF_STREAM, MFT_MESSAGE_SET_D3D_MANAGER, MFT_OUTPUT_STREAM_INFO,
    MFT_REGISTER_TYPE_INFO, MFSTARTUP_NOSOCKET, MF_MT_AVG_BITRATE, MF_MT_FRAME_RATE,
    MF_MT_FRAME_SIZE, MF_MT_INTERLACE_MODE, MF_MT_MAJOR_TYPE, MF_MT_MPEG2_PROFILE,
    MF_MT_MPEG_SEQUENCE_HEADER, MF_MT_PIXEL_ASPECT_RATIO, MF_MT_SUBTYPE, MF_TRANSFORM_ASYNC,
    MF_TRANSFORM_ASYNC_UNLOCK, MF_VERSION,
};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_MULTITHREADED,
};
use windows::Win32::System::Variant::{VARIANT, VARIANT_0, VARIANT_0_0, VARIANT_0_0_0, VT_BOOL, VT_UI4};
use windows_core::{GUID, Interface, PWSTR};

use crate::video_encoder::{EncodedVideoPacket, VideoEncoderConfig};

/// RAII guard for COM + MediaFoundation platform initialization on the current thread.
pub struct MfRuntimeGuard {
    com_initialized: bool,
    mf_started: bool,
}

impl MfRuntimeGuard {
    pub fn new() -> Result<Self, String> {
        let com_hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let com_initialized = if com_hr.is_ok() {
            true
        } else if com_hr == RPC_E_CHANGED_MODE {
            false
        } else {
            return Err(format!("CoInitializeEx failed: {:?}", com_hr));
        };

        if let Err(e) = unsafe { MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET) } {
            if com_initialized {
                unsafe { CoUninitialize() };
            }
            return Err(format!("MFStartup failed: {e}"));
        }

        Ok(Self {
            com_initialized,
            mf_started: true,
        })
    }
}

impl Drop for MfRuntimeGuard {
    fn drop(&mut self) {
        if self.mf_started {
            unsafe {
                let _ = MFShutdown();
            }
        }
        if self.com_initialized {
            unsafe {
                CoUninitialize();
            }
        }
    }
}

#[inline]
pub fn pack_u32_pair(hi: u32, lo: u32) -> u64 {
    ((hi as u64) << 32) | (lo as u64)
}

pub fn variant_u32(val: u32) -> VARIANT {
    VARIANT {
        Anonymous: VARIANT_0 {
            Anonymous: ManuallyDrop::new(VARIANT_0_0 {
                vt: VT_UI4,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: VARIANT_0_0_0 { ulVal: val },
            }),
        },
    }
}

pub fn variant_bool(val: bool) -> VARIANT {
    VARIANT {
        Anonymous: VARIANT_0 {
            Anonymous: ManuallyDrop::new(VARIANT_0_0 {
                vt: VT_BOOL,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: VARIANT_0_0_0 {
                    boolVal: if val { VARIANT_TRUE } else { VARIANT_FALSE },
                },
            }),
        },
    }
}

pub fn set_codec_u32(codec: &ICodecAPI, key: &GUID, val: u32) -> windows_core::Result<()> {
    let var = variant_u32(val);
    unsafe { codec.SetValue(key, &var) }
}

pub fn set_codec_bool(codec: &ICodecAPI, key: &GUID, val: bool) -> windows_core::Result<()> {
    let var = variant_bool(val);
    unsafe { codec.SetValue(key, &var) }
}

pub fn read_activate_friendly_name(act: &IMFActivate) -> String {
    let mut ptr = PWSTR::null();
    let mut len = 0u32;
    let res = unsafe { act.GetAllocatedString(&MFT_FRIENDLY_NAME_Attribute, &mut ptr, &mut len) };
    if res.is_err() || ptr.is_null() {
        return "Hardware H.264 MFT".to_string();
    }
    let name = unsafe { ptr.to_string() }.unwrap_or_else(|_| "Hardware H.264 MFT".to_string());
    unsafe { CoTaskMemFree(Some(ptr.0 as *const _)) };
    if name.trim().is_empty() {
        "Hardware H.264 MFT".to_string()
    } else {
        name
    }
}

/// Computes `(max_bitrate_bps, vbv_buffer_size_bytes)` to cap scene-cut bitrate spikes.
pub fn compute_vbv_params(bitrate_bps: u32) -> (u32, u32) {
    if bitrate_bps == 0 {
        return (0, 0);
    }
    let max_bitrate_bps = ((bitrate_bps as f64) * 1.25)
        .round()
        .min(u32::MAX as f64) as u32;
    let max_bitrate_bps = max_bitrate_bps.max(bitrate_bps);
    // MediaFoundation CODECAPI_AVEncCommonBufferSize is in bytes; 0.5s buffer = bitrate_bps / 8 / 2.
    let buffer_size_bytes = (bitrate_bps / 16).max(1);
    (max_bitrate_bps, buffer_size_bytes)
}

pub fn apply_codec_api_settings(
    codec: &ICodecAPI,
    fps: u32,
    bitrate_bps: u32,
) {
    if set_codec_u32(
        codec,
        &CODECAPI_AVEncCommonRateControlMode,
        eAVEncCommonRateControlMode_CBR.0 as u32,
    )
    .is_err()
    {
        let _ = set_codec_u32(
            codec,
            &CODECAPI_AVEncCommonRateControlMode,
            eAVEncCommonRateControlMode_PeakConstrainedVBR.0 as u32,
        );
    }

    let (max_bitrate_bps, buffer_size_bytes) = compute_vbv_params(bitrate_bps);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncCommonMeanBitRate, bitrate_bps);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncCommonMaxBitRate, max_bitrate_bps);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncCommonBufferSize, buffer_size_bytes);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncMPVDefaultBPictureCount, 0);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncMPVGOPSize, fps.max(1).saturating_mul(2));
    if set_codec_bool(codec, &CODECAPI_AVLowLatencyMode, true).is_err() {
        let _ = set_codec_u32(codec, &CODECAPI_AVLowLatencyMode, 1);
    }
    if set_codec_bool(codec, &CODECAPI_AVEncCommonLowLatency, true).is_err() {
        let _ = set_codec_u32(codec, &CODECAPI_AVEncCommonLowLatency, 1);
    }
}

pub fn update_bitrate(codec: &ICodecAPI, bitrate_bps: u32) -> Result<(), String> {
    set_codec_u32(codec, &CODECAPI_AVEncCommonMeanBitRate, bitrate_bps)
        .map_err(|e| format!("Failed to update bitrate: {e}"))?;
    let (max_bitrate_bps, buffer_size_bytes) = compute_vbv_params(bitrate_bps);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncCommonMaxBitRate, max_bitrate_bps);
    let _ = set_codec_u32(codec, &CODECAPI_AVEncCommonBufferSize, buffer_size_bytes);
    Ok(())
}

pub fn build_h264_output_type(
    config: VideoEncoderConfig,
    profile: i32,
) -> Result<IMFMediaType, String> {
    let mt = unsafe { MFCreateMediaType() }.map_err(|e| format!("MFCreateMediaType out: {e}"))?;
    unsafe {
        mt.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
            .map_err(|e| format!("SetGUID major out: {e}"))?;
        mt.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)
            .map_err(|e| format!("SetGUID subtype H264: {e}"))?;
        mt.SetUINT32(&MF_MT_AVG_BITRATE, config.bitrate_bps)
            .map_err(|e| format!("SetUINT32 bitrate: {e}"))?;
        mt.SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(config.width, config.height))
            .map_err(|e| format!("SetUINT64 frame size out: {e}"))?;
        mt.SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(config.fps.max(1), 1))
            .map_err(|e| format!("SetUINT64 frame rate out: {e}"))?;
        mt.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
            .map_err(|e| format!("SetUINT32 interlace out: {e}"))?;
        mt.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1))
            .map_err(|e| format!("SetUINT64 PAR out: {e}"))?;
        let _ = mt.SetUINT32(&MF_MT_MPEG2_PROFILE, profile as u32);
    }
    Ok(mt)
}

pub fn build_nv12_input_type(config: VideoEncoderConfig) -> Result<IMFMediaType, String> {
    let mt = unsafe { MFCreateMediaType() }.map_err(|e| format!("MFCreateMediaType in: {e}"))?;
    unsafe {
        mt.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
            .map_err(|e| format!("SetGUID major in: {e}"))?;
        mt.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)
            .map_err(|e| format!("SetGUID subtype NV12: {e}"))?;
        mt.SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(config.width, config.height))
            .map_err(|e| format!("SetUINT64 frame size in: {e}"))?;
        mt.SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(config.fps.max(1), 1))
            .map_err(|e| format!("SetUINT64 frame rate in: {e}"))?;
        mt.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
            .map_err(|e| format!("SetUINT32 interlace in: {e}"))?;
        mt.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1))
            .map_err(|e| format!("SetUINT64 PAR in: {e}"))?;
    }
    Ok(mt)
}

pub fn query_stream_ids(transform: &IMFTransform) -> Result<(u32, u32), String> {
    let mut in_ids = [0u32; 1];
    let mut out_ids = [0u32; 1];
    match unsafe { transform.GetStreamIDs(&mut in_ids, &mut out_ids) } {
        Ok(()) => Ok((in_ids[0], out_ids[0])),
        Err(e) if e.code() == E_NOTIMPL => Ok((0, 0)),
        Err(e) => Err(format!("GetStreamIDs failed: {e}")),
    }
}

pub fn configure_mft_types_and_streams(
    transform: &IMFTransform,
    config: VideoEncoderConfig,
) -> Result<(u32, u32, MFT_OUTPUT_STREAM_INFO), String> {
    let (in_id, out_id) = query_stream_ids(transform)?;

    let out_main = build_h264_output_type(config, eAVEncH264VProfile_Main.0)?;
    if let Err(err_main) = unsafe { transform.SetOutputType(out_id, &out_main, 0) } {
        let out_base = build_h264_output_type(config, eAVEncH264VProfile_Base.0)?;
        unsafe { transform.SetOutputType(out_id, &out_base, 0) }
            .map_err(|e| format!("SetOutputType(H264 Main/Base) failed: {err_main}; {e}"))?;
    }

    let nv12_type = build_nv12_input_type(config)?;
    if let Err(direct_err) = unsafe { transform.SetInputType(in_id, &nv12_type, 0) } {
        let mut idx = 0u32;
        let mut set_ok = false;
        while let Ok(avail) = unsafe { transform.GetInputAvailableType(in_id, idx) } {
            idx += 1;
            if unsafe { avail.GetGUID(&MF_MT_SUBTYPE) }.ok() == Some(MFVideoFormat_NV12) {
                unsafe {
                    let _ = avail.SetUINT64(
                        &MF_MT_FRAME_SIZE,
                        pack_u32_pair(config.width, config.height),
                    );
                    let _ = avail.SetUINT64(
                        &MF_MT_FRAME_RATE,
                        pack_u32_pair(config.fps.max(1), 1),
                    );
                    let _ = avail.SetUINT32(
                        &MF_MT_INTERLACE_MODE,
                        MFVideoInterlace_Progressive.0 as u32,
                    );
                    let _ = avail.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1));
                }
                if unsafe { transform.SetInputType(in_id, &avail, 0) }.is_ok() {
                    set_ok = true;
                    break;
                }
            }
        }
        if !set_ok {
            return Err(format!("SetInputType(NV12) failed: {direct_err}"));
        }
    }

    if let Ok(codec) = transform.cast::<ICodecAPI>() {
        apply_codec_api_settings(&codec, config.fps, config.bitrate_bps);
    }

    let out_info = unsafe { transform.GetOutputStreamInfo(out_id) }
        .map_err(|e| format!("GetOutputStreamInfo failed: {e}"))?;
    Ok((in_id, out_id, out_info))
}

pub fn extract_sequence_header(transform: &IMFTransform, out_id: u32) -> Option<Vec<u8>> {
    let mt = unsafe { transform.GetOutputCurrentType(out_id) }.ok()?;
    let size = unsafe { mt.GetBlobSize(&MF_MT_MPEG_SEQUENCE_HEADER) }.ok()?;
    if size == 0 {
        return None;
    }
    let mut buf = vec![0u8; size as usize];
    unsafe { mt.GetBlob(&MF_MT_MPEG_SEQUENCE_HEADER, &mut buf, None) }.ok()?;
    if buf.is_empty() { None } else { Some(buf) }
}

pub fn enumerate_hw_h264_activates() -> Result<Vec<IMFActivate>, String> {
    let input_type = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_NV12,
    };
    let output_type = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_H264,
    };
    let flags = MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_ASYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER;

    let mut pp_activates: *mut Option<IMFActivate> = std::ptr::null_mut();
    let mut count = 0u32;
    unsafe {
        MFTEnumEx(
            MFT_CATEGORY_VIDEO_ENCODER,
            flags,
            Some(&input_type),
            Some(&output_type),
            &mut pp_activates,
            &mut count,
        )
    }
    .map_err(|e| format!("MFTEnumEx failed: {e}"))?;

    let mut list = Vec::with_capacity(count as usize);
    if !pp_activates.is_null() {
        unsafe {
            let raw_slice = slice::from_raw_parts_mut(pp_activates, count as usize);
            for slot in raw_slice {
                if let Some(act) = slot.take() {
                    list.push(act);
                }
            }
            CoTaskMemFree(Some(pp_activates as *const _));
        }
    }
    Ok(list)
}

pub fn build_dxgi_sample(
    nv12_tex: &ID3D11Texture2D,
    ts_100ns: i64,
    duration_100ns: i64,
) -> Result<IMFSample, String> {
    let buf = unsafe { MFCreateDXGISurfaceBuffer(&ID3D11Texture2D::IID, nv12_tex, 0, false) }
        .map_err(|e| format!("MFCreateDXGISurfaceBuffer failed: {e}"))?;
    let sample = unsafe { MFCreateSample() }.map_err(|e| format!("MFCreateSample failed: {e}"))?;
    unsafe {
        sample
            .AddBuffer(&buf)
            .map_err(|e| format!("AddBuffer failed: {e}"))?;
        sample
            .SetSampleTime(ts_100ns)
            .map_err(|e| format!("SetSampleTime failed: {e}"))?;
        sample
            .SetSampleDuration(duration_100ns)
            .map_err(|e| format!("SetSampleDuration failed: {e}"))?;
    }
    Ok(sample)
}

pub fn extract_packet(
    sample: &IMFSample,
    config: VideoEncoderConfig,
    fallback_ts_100ns: i64,
) -> Result<EncodedVideoPacket, String> {
    let is_keyframe = unsafe { sample.GetUINT32(&MFSampleExtension_CleanPoint) }.unwrap_or(0) != 0;
    let ts_100ns = unsafe { sample.GetSampleTime() }.unwrap_or(fallback_ts_100ns);
    let timestamp_us = (ts_100ns.max(0) as u64) / 10;

    let buf = unsafe { sample.ConvertToContiguousBuffer() }
        .map_err(|e| format!("ConvertToContiguousBuffer failed: {e}"))?;
    let mut ptr = std::ptr::null_mut();
    let mut len = 0u32;
    unsafe { buf.Lock(&mut ptr, None, Some(&mut len)) }
        .map_err(|e| format!("IMFMediaBuffer::Lock failed: {e}"))?;
    let data = if ptr.is_null() || len == 0 {
        Vec::new()
    } else {
        unsafe { slice::from_raw_parts(ptr, len as usize) }.to_vec()
    };
    unsafe {
        let _ = buf.Unlock();
    }

    Ok(EncodedVideoPacket {
        width: config.width,
        height: config.height,
        timestamp_us,
        is_keyframe,
        data,
    })
}

pub struct ActivatedMft {
    pub transform: IMFTransform,
    pub event_gen: Option<IMFMediaEventGenerator>,
    pub codec_api: Option<ICodecAPI>,
    pub in_stream_id: u32,
    pub out_stream_id: u32,
    pub output_stream_info: MFT_OUTPUT_STREAM_INFO,
}

pub fn activate_hw_h264_mft(
    act: &IMFActivate,
    dxgi_mgr: &IMFDXGIDeviceManager,
    config: VideoEncoderConfig,
) -> Result<ActivatedMft, String> {
    let transform: IMFTransform = unsafe { act.ActivateObject() }
        .map_err(|e| format!("ActivateObject failed: {e}"))?;

    let mut is_async = false;
    if let Ok(attrs) = unsafe { transform.GetAttributes() } {
        if unsafe { attrs.GetUINT32(&MF_TRANSFORM_ASYNC) }.unwrap_or(0) != 0 {
            unsafe { attrs.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1) }
                .map_err(|e| format!("MF_TRANSFORM_ASYNC_UNLOCK failed: {e}"))?;
            is_async = true;
        }
    }

    let event_gen = if is_async {
        Some(
            transform
                .cast::<IMFMediaEventGenerator>()
                .map_err(|e| format!("Async MFT lacks IMFMediaEventGenerator: {e}"))?,
        )
    } else {
        None
    };

    unsafe { transform.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, dxgi_mgr.as_raw() as usize) }
        .map_err(|e| format!("MFT_MESSAGE_SET_D3D_MANAGER failed: {e}"))?;

    let codec_api = transform.cast::<ICodecAPI>().ok();
    if let Some(codec) = &codec_api {
        apply_codec_api_settings(codec, config.fps, config.bitrate_bps);
    }

    let (in_stream_id, out_stream_id, output_stream_info) =
        configure_mft_types_and_streams(&transform, config)?;

    unsafe {
        transform
            .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
            .map_err(|e| format!("BEGIN_STREAMING failed: {e}"))?;
        transform
            .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)
            .map_err(|e| format!("START_OF_STREAM failed: {e}"))?;
    }

    Ok(ActivatedMft {
        transform,
        event_gen,
        codec_api,
        in_stream_id,
        out_stream_id,
        output_stream_info,
    })
}

#[cfg(test)]
mod tests {
    use super::compute_vbv_params;

    #[test]
    fn compute_vbv_params_caps_max_bitrate_and_half_second_byte_buffer() {
        assert_eq!(compute_vbv_params(10_000_000), (12_500_000, 625_000));
        assert_eq!(compute_vbv_params(8_000_000), (10_000_000, 500_000));
        assert_eq!(compute_vbv_params(0), (0, 0));
        assert_eq!(compute_vbv_params(1), (1, 1));
        assert_eq!(compute_vbv_params(u32::MAX), (u32::MAX, u32::MAX / 16));
    }
}
