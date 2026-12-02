//! Zero-copy Direct3D 11 GPU video processor converting BGRA8 / RGBA16F textures into NV12.

use std::mem::ManuallyDrop;

use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Device, ID3D11DeviceContext, ID3D11Resource, ID3D11Texture2D, ID3D11VideoContext,
    ID3D11VideoContext1, ID3D11VideoDevice, ID3D11VideoProcessor, ID3D11VideoProcessorEnumerator,
    ID3D11VideoProcessorInputView, ID3D11VideoProcessorOutputView, D3D11_TEX2D_VPIV,
    D3D11_TEXTURE2D_DESC, D3D11_VIDEO_COLOR, D3D11_VIDEO_COLOR_0, D3D11_VIDEO_COLOR_RGBA,
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0,
    D3D11_VIDEO_PROCESSOR_STREAM, D3D11_VPIV_DIMENSION_TEXTURE2D,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709, DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
    DXGI_FORMAT, DXGI_FORMAT_R16G16B16A16_FLOAT,
};
use windows_core::Interface;

use crate::d3d11_hdr_tonemap::D3D11HdrTonemapper;
use crate::d3d11_ring::{
    create_nv12_ring, create_processor_pair, enable_multithread_protection,
    rebuild_ring_output_views,
};

/// Rounds `dim` down to an even positive pixel count (`>= 2`) required by NV12 4:2:0 subsampling.
#[inline]
pub fn round_even_dim(dim: u32) -> u32 {
    (dim & !1).max(2)
}

/// Computes an even-aligned centered destination rectangle preserving aspect ratio.
pub fn compute_aspect_fit_rect(src_w: u32, src_h: u32, dst_w: u32, dst_h: u32) -> RECT {
    if src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 {
        return RECT::default();
    }

    let (fit_w, fit_h) = if (src_w as u64) * (dst_h as u64) >= (dst_w as u64) * (src_h as u64) {
        let h = (((dst_w as u64) * (src_h as u64)) / (src_w as u64)) as u32;
        (dst_w, round_even_dim(h).min(dst_h))
    } else {
        let w = (((dst_h as u64) * (src_w as u64)) / (src_h as u64)) as u32;
        (round_even_dim(w).min(dst_w), dst_h)
    };

    let left = (((dst_w - fit_w) / 2) & !1) as i32;
    let top = (((dst_h - fit_h) / 2) & !1) as i32;
    RECT {
        left,
        top,
        right: left + fit_w as i32,
        bottom: top + fit_h as i32,
    }
}

const MAX_CACHED_INPUT_VIEWS: usize = 8;

/// Reusable GPU VideoProcessor converting BGRA8/RGBA16F textures into a 2-slot NV12 VRAM ring.
pub struct D3D11Nv12Converter {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext,
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    nv12_textures: [ID3D11Texture2D; 2],
    output_views: [ID3D11VideoProcessorOutputView; 2],
    cached_inputs: Vec<(usize, ID3D11VideoProcessorInputView)>,
    last_src_format: Option<DXGI_FORMAT>,
    hdr_tonemapper: Option<D3D11HdrTonemapper>,
    hdr_white_scale: f32,
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
}

impl D3D11Nv12Converter {
    /// Creates a GPU color-space/scale converter targeting an even-aligned 2-slot `NV12` ring.
    pub fn new(
        device: ID3D11Device,
        src_w: u32,
        src_h: u32,
        dst_w: u32,
        dst_h: u32,
    ) -> Result<Self, String> {
        if src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 {
            return Err(format!(
                "Invalid D3D11Nv12Converter dimensions: {src_w}x{src_h} -> {dst_w}x{dst_h}"
            ));
        }

        let dst_w = round_even_dim(dst_w);
        let dst_h = round_even_dim(dst_h);
        enable_multithread_protection(&device);

        let context = unsafe { device.GetImmediateContext() }
            .map_err(|e| format!("GetImmediateContext failed: {e}"))?;
        let video_device: ID3D11VideoDevice = device
            .cast()
            .map_err(|e| format!("Device lacks ID3D11VideoDevice: {e}"))?;
        let video_context: ID3D11VideoContext = context
            .cast()
            .map_err(|e| format!("Context lacks ID3D11VideoContext: {e}"))?;

        let (enumerator, processor) =
            create_processor_pair(&video_device, src_w, src_h, dst_w, dst_h)?;
        let (nv12_textures, output_views) =
            create_nv12_ring(&device, &video_device, &enumerator, dst_w, dst_h)?;

        Ok(Self {
            device,
            context,
            video_device,
            video_context,
            enumerator,
            processor,
            nv12_textures,
            output_views,
            cached_inputs: Vec::with_capacity(MAX_CACHED_INPUT_VIEWS),
            last_src_format: None,
            hdr_tonemapper: None,
            hdr_white_scale: 3.0,
            src_w,
            src_h,
            dst_w,
            dst_h,
        })
    }

    pub fn device(&self) -> &ID3D11Device {
        &self.device
    }

    pub fn output_dims(&self) -> (u32, u32) {
        (self.dst_w, self.dst_h)
    }

    pub fn set_hdr_white_scale(&mut self, white_scale: f32) {
        self.hdr_white_scale = white_scale.max(0.8);
    }

    /// Converts and aspect-fits `src_tex` into ring slot `0` without CPU copies.
    pub fn convert_bgra_to_nv12(
        &mut self,
        src_tex: &ID3D11Texture2D,
        src_w: u32,
        src_h: u32,
    ) -> Result<&ID3D11Texture2D, String> {
        self.blt_into_slot(0, src_tex, src_w, src_h)?;
        Ok(&self.nv12_textures[0])
    }

    /// Converts `src_tex` on GPU into `slot` (`0` or `1`) and returns a zero-copy COM handle.
    pub fn convert_bgra_to_nv12_slot(
        &mut self,
        slot: usize,
        src_tex: &ID3D11Texture2D,
        src_w: u32,
        src_h: u32,
    ) -> Result<ID3D11Texture2D, String> {
        self.blt_into_slot(slot, src_tex, src_w, src_h)?;
        Ok(self.nv12_textures[slot].clone())
    }

    fn blt_into_slot(
        &mut self,
        slot: usize,
        src_tex: &ID3D11Texture2D,
        src_w: u32,
        src_h: u32,
    ) -> Result<(), String> {
        if slot >= self.nv12_textures.len() {
            return Err(format!("Invalid NV12 ring slot index: {slot}"));
        }
        if src_w == 0 || src_h == 0 {
            return Err(format!("Invalid source texture dimensions: {src_w}x{src_h}"));
        }

        if src_w != self.src_w || src_h != self.src_h {
            self.reconfigure_source(src_w, src_h)?;
        }

        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { src_tex.GetDesc(&mut desc) };
        let tonemapped = if desc.Format == DXGI_FORMAT_R16G16B16A16_FLOAT {
            if self.hdr_tonemapper.is_none() {
                self.hdr_tonemapper = Some(D3D11HdrTonemapper::new(
                    self.device.clone(),
                    self.context.clone(),
                )?);
            }
            let tm = self.hdr_tonemapper.as_mut().expect("tonemapper initialized");
            Some(tm.tonemap_to_bgra8(src_tex, src_w, src_h, self.hdr_white_scale)?)
        } else {
            None
        };
        let effective_src = tonemapped.as_ref().unwrap_or(src_tex);

        self.sync_color_space(effective_src)?;
        let input_view = self.get_or_create_input_view(effective_src)?;

        let src_rect = RECT { left: 0, top: 0, right: src_w as i32, bottom: src_h as i32 };
        let dst_rect = compute_aspect_fit_rect(src_w, src_h, self.dst_w, self.dst_h);
        let full_target = RECT { left: 0, top: 0, right: self.dst_w as i32, bottom: self.dst_h as i32 };
        let black = D3D11_VIDEO_COLOR {
            Anonymous: D3D11_VIDEO_COLOR_0 { RGBA: D3D11_VIDEO_COLOR_RGBA { R: 0.0, G: 0.0, B: 0.0, A: 1.0 } },
        };

        unsafe {
            self.video_context.VideoProcessorSetOutputBackgroundColor(&self.processor, false, &black);
            self.video_context.VideoProcessorSetStreamSourceRect(&self.processor, 0, true, Some(&src_rect));
            self.video_context.VideoProcessorSetStreamDestRect(&self.processor, 0, true, Some(&dst_rect));
            self.video_context.VideoProcessorSetOutputTargetRect(&self.processor, true, Some(&full_target));

            let stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: ManuallyDrop::new(Some(input_view)),
                ..Default::default()
            };

            self.video_context
                .VideoProcessorBlt(&self.processor, &self.output_views[slot], 0, &[stream])
                .map_err(|e| format!("VideoProcessorBlt failed: {e}"))?;
            self.context.Flush();
        }

        Ok(())
    }

    fn reconfigure_source(&mut self, src_w: u32, src_h: u32) -> Result<(), String> {
        let (enumerator, processor) =
            create_processor_pair(&self.video_device, src_w, src_h, self.dst_w, self.dst_h)?;
        let output_views =
            rebuild_ring_output_views(&self.video_device, &enumerator, &self.nv12_textures)?;
        self.enumerator = enumerator;
        self.processor = processor;
        self.output_views = output_views;
        self.cached_inputs.clear();
        self.last_src_format = None;
        self.src_w = src_w;
        self.src_h = src_h;
        Ok(())
    }

    fn get_or_create_input_view(
        &mut self,
        src_tex: &ID3D11Texture2D,
    ) -> Result<ID3D11VideoProcessorInputView, String> {
        let tex_ptr = src_tex.as_raw() as usize;
        if let Some((_, view)) = self.cached_inputs.iter().find(|(ptr, _)| *ptr == tex_ptr) {
            return Ok(view.clone());
        }

        let res: ID3D11Resource = src_tex
            .cast()
            .map_err(|e| format!("Source texture lacks ID3D11Resource: {e}"))?;
        let desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            FourCC: 0,
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 {
                Texture2D: D3D11_TEX2D_VPIV { MipSlice: 0, ArraySlice: 0 },
            },
        };
        let mut view: Option<ID3D11VideoProcessorInputView> = None;
        unsafe { self.video_device.CreateVideoProcessorInputView(&res, &self.enumerator, &desc, Some(&mut view)) }
            .map_err(|e| format!("CreateVideoProcessorInputView failed: {e}"))?;
        let view = view.ok_or_else(|| "CreateVideoProcessorInputView returned null".to_string())?;
        if self.cached_inputs.len() >= MAX_CACHED_INPUT_VIEWS {
            self.cached_inputs.remove(0);
        }
        self.cached_inputs.push((tex_ptr, view.clone()));
        Ok(view)
    }

    fn sync_color_space(&mut self, src_tex: &ID3D11Texture2D) -> Result<(), String> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { src_tex.GetDesc(&mut desc) };
        if self.last_src_format == Some(desc.Format) {
            return Ok(());
        }
        if let Ok(vc1) = self.video_context.cast::<ID3D11VideoContext1>() {
            unsafe {
                vc1.VideoProcessorSetStreamColorSpace1(&self.processor, 0, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);
                vc1.VideoProcessorSetOutputColorSpace1(&self.processor, DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709);
            }
        }
        self.last_src_format = Some(desc.Format);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Foundation::HMODULE;
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP, D3D_FEATURE_LEVEL_11_0,
    };
    use windows::Win32::Graphics::Direct3D10::ID3D10Multithread;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_CREATE_DEVICE_VIDEO_SUPPORT, D3D11_SDK_VERSION,
        D3D11_USAGE_DEFAULT,
    };
    use windows::Win32::Graphics::Dxgi::Common::{
        DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_NV12, DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_SAMPLE_DESC,
    };

    fn create_test_video_device() -> Option<ID3D11Device> {
        let flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT;
        let levels = [D3D_FEATURE_LEVEL_11_0];
        for driver in [D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP] {
            let mut dev = None;
            if unsafe {
                D3D11CreateDevice(None, driver, HMODULE::default(), flags, Some(&levels), D3D11_SDK_VERSION, Some(&mut dev), None, None)
            }.is_ok() {
                if let Some(d) = dev.filter(|d| d.cast::<ID3D11VideoDevice>().is_ok()) {
                    return Some(d);
                }
            }
        }
        None
    }

    fn create_test_texture(device: &ID3D11Device, w: u32, h: u32, format: DXGI_FORMAT) -> ID3D11Texture2D {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: w, Height: h, MipLevels: 1, ArraySize: 1, Format: format,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
            CPUAccessFlags: 0, MiscFlags: 0,
        };
        let mut tex = None;
        unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex)) }.expect("test texture");
        tex.unwrap()
    }

    #[test]
    fn round_even_dim_aligns_odd_and_clamps_minimum() {
        assert_eq!(round_even_dim(0), 2);
        assert_eq!(round_even_dim(1), 2);
        assert_eq!(round_even_dim(2), 2);
        assert_eq!(round_even_dim(1921), 1920);
        assert_eq!(round_even_dim(1080), 1080);
    }

    #[test]
    fn aspect_fit_rect_preserves_16_9_inside_16_9() {
        let r = compute_aspect_fit_rect(2560, 1440, 1920, 1080);
        assert_eq!((r.left, r.top, r.right, r.bottom), (0, 0, 1920, 1080));
    }

    #[test]
    fn aspect_fit_rect_letterboxes_ultrawide_source() {
        let r = compute_aspect_fit_rect(3440, 1440, 1920, 1080);
        assert_eq!(r.left, 0);
        assert_eq!(r.right, 1920);
        let h = r.bottom - r.top;
        assert_eq!(h % 2, 0);
        assert!((h - 804).abs() <= 2, "unexpected fitted height: {h}");
        assert_eq!(r.top, ((1080 - h) / 2) & !1);
    }

    #[test]
    fn aspect_fit_rect_pillarboxes_tall_source() {
        let r = compute_aspect_fit_rect(1080, 1920, 1920, 1080);
        assert_eq!(r.top, 0);
        assert_eq!(r.bottom, 1080);
        let w = r.right - r.left;
        assert_eq!(w % 2, 0);
        assert!((w - 608).abs() <= 2, "unexpected fitted width: {w}");
        assert_eq!(r.left, ((1920 - w) / 2) & !1);
    }

    #[test]
    fn gpu_converter_blts_bgra_to_nv12_and_handles_source_resize() {
        let Some(device) = create_test_video_device() else {
            return;
        };
        let mut conv =
            D3D11Nv12Converter::new(device.clone(), 640, 360, 321, 181).expect("converter init");
        assert_eq!(conv.output_dims(), (320, 180));
        assert_eq!(conv.device().as_raw(), device.as_raw());

        let src1 = create_test_texture(&device, 640, 360, DXGI_FORMAT_B8G8R8A8_UNORM);
        let out1 = conv.convert_bgra_to_nv12(&src1, 640, 360).expect("first blt");
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { out1.GetDesc(&mut desc) };
        assert_eq!(desc.Format, DXGI_FORMAT_NV12);
        assert_eq!((desc.Width, desc.Height), (320, 180));

        // Second call with resized source must cleanly recreate processor and succeed
        let src2 = create_test_texture(&device, 800, 600, DXGI_FORMAT_B8G8R8A8_UNORM);
        let out2 = conv.convert_bgra_to_nv12(&src2, 800, 600).expect("resized blt");
        unsafe { out2.GetDesc(&mut desc) };
        assert_eq!(desc.Format, DXGI_FORMAT_NV12);
        assert_eq!((desc.Width, desc.Height), (320, 180));
    }

    #[test]
    fn gpu_converter_accepts_rgba8_on_wgc_style_bgra_only_device() {
        let levels = [D3D_FEATURE_LEVEL_11_0];
        let mut dev = None;
        if unsafe {
            D3D11CreateDevice(
                None, D3D_DRIVER_TYPE_HARDWARE, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&levels), D3D11_SDK_VERSION, Some(&mut dev), None, None,
            )
        }.is_err() {
            return;
        }
        let device = dev.unwrap();
        if std::env::var_os("CI").is_some() && device.cast::<ID3D11VideoDevice>().is_err() { return; }
        let mut conv = D3D11Nv12Converter::new(device.clone(), 640, 360, 640, 360)
            .expect("converter on BGRA_SUPPORT-only device");
        let tex = create_test_texture(&device, 640, 360, DXGI_FORMAT_R8G8B8A8_UNORM);
        let out = conv.convert_bgra_to_nv12(&tex, 640, 360).expect("VideoProcessorBlt on R8G8B8A8_UNORM");
        let mut out_desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { out.GetDesc(&mut out_desc) };
        assert_eq!(out_desc.Format, DXGI_FORMAT_NV12);
    }

    fn create_hdr_split_texture(device: &ID3D11Device, w: u32, h: u32) -> ID3D11Texture2D {
        use windows::Win32::Graphics::Direct3D11::D3D11_SUBRESOURCE_DATA;
        let f16 = |val: f32| -> u16 {
            let b = val.to_bits();
            let sign = ((b >> 16) & 0x8000) as u16;
            let exp = ((b >> 23) & 0xff) as i32 - 127 + 15;
            let mant = (b & 0x007f_ffff) >> 13;
            if exp <= 0 { sign } else if exp >= 31 { sign | 0x7c00 } else { sign | ((exp as u16) << 10) | (mant as u16) }
        };
        let white = [f16(3.0), f16(3.0), f16(3.0), f16(1.0)];
        let red = [f16(6.0), f16(0.2), f16(0.2), f16(1.0)];
        let mut data = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            let px = if y < h / 2 { white } else { red };
            for _ in 0..w { data.extend_from_slice(&px); }
        }
        let desc = D3D11_TEXTURE2D_DESC {
            Width: w, Height: h, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_R16G16B16A16_FLOAT,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32, CPUAccessFlags: 0, MiscFlags: 0,
        };
        let init = D3D11_SUBRESOURCE_DATA { pSysMem: data.as_ptr().cast(), SysMemPitch: w * 8, SysMemSlicePitch: 0 };
        let mut tex = None;
        unsafe { device.CreateTexture2D(&desc, Some(&init), Some(&mut tex)) }.expect("hdr split tex");
        tex.unwrap()
    }

    #[test]
    fn gpu_converter_tonemaps_hdr_rgba16f_to_non_black_nv12() {
        use windows::Win32::Graphics::Direct3D11::{D3D11_CPU_ACCESS_READ, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_USAGE_STAGING};
        let Some(device) = create_test_video_device() else { return; };
        let mut conv = D3D11Nv12Converter::new(device.clone(), 64, 64, 64, 64).expect("converter init");
        let hdr_tex = create_hdr_split_texture(&device, 64, 64);
        let nv12_tex = conv.convert_bgra_to_nv12(&hdr_tex, 64, 64).expect("hdr -> nv12").clone();

        let stg_desc = D3D11_TEXTURE2D_DESC {
            Width: 64, Height: 64, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_NV12,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_STAGING,
            BindFlags: 0, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, MiscFlags: 0,
        };
        let mut stg = None;
        unsafe { device.CreateTexture2D(&stg_desc, None, Some(&mut stg)) }.expect("nv12 staging");
        let stg = stg.unwrap();
        let ctx = unsafe { device.GetImmediateContext() }.expect("ctx");
        let (dst_res, src_res): (ID3D11Resource, ID3D11Resource) = (stg.cast().unwrap(), nv12_tex.cast().unwrap());
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            ctx.CopyResource(&dst_res, &src_res);
            ctx.Map(&dst_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).expect("map nv12");
        }
        let pitch = mapped.RowPitch as usize;
        let base = mapped.pData as *const u8;
        let y_white = unsafe { *base.add(8 * pitch + 16) };
        let v_red = unsafe { *base.add((64 + 24) * pitch + 16 * 2 + 1) };
        unsafe { ctx.Unmap(&dst_res, 0) };
        assert!(y_white > 150, "expected bright non-black white Y luma > 150, got {y_white}");
        assert!(v_red > 150, "expected red V chroma > 150, got {v_red}");
    }

    #[test]
    fn gpu_hdr_tonemap_nv12_encodes_real_h264_packets() {
        use crate::mf_h264::{contains_annex_b_start_code, MfH264Encoder};
        use crate::video_encoder::VideoEncoderConfig;
        let Some(device) = create_test_video_device() else { return; };
        let cfg = VideoEncoderConfig { width: 256, height: 256, fps: 60, bitrate_bps: 4_000_000 };
        let mut encoder = match MfH264Encoder::new(device.clone(), cfg) {
            Ok(enc) => enc,
            Err(_) if std::env::var_os("CI").is_some() => return,
            Err(e) => panic!("MfH264Encoder::new failed: {e}"),
        };
        let mut conv = D3D11Nv12Converter::new(device.clone(), 256, 256, 256, 256).expect("converter");
        let hdr_tex = create_hdr_split_texture(&device, 256, 256);
        let mut packets = Vec::new();
        for i in 0..6u32 {
            let nv12 = conv.convert_bgra_to_nv12_slot((i as usize) & 1, &hdr_tex, 256, 256).expect("nv12 blt");
            packets.extend(encoder.encode_nv12_texture(&nv12, (i as i64) * 166_667, 166_667).expect("h264 encode"));
        }
        assert!(!packets.is_empty(), "expected encoded H.264 packets from tonemapped HDR");
        assert!(packets[0].is_keyframe, "first packet must be a keyframe");
        assert!(contains_annex_b_start_code(&packets[0].data), "missing Annex-B start code");
    }

    #[test]
    fn gpu_converter_two_slot_ring_blts_distinct_nv12_textures() {
        let Some(device) = create_test_video_device() else { return; };
        let mut conv = D3D11Nv12Converter::new(device.clone(), 640, 360, 640, 360).expect("converter init");
        if let Ok(mt) = device.cast::<ID3D10Multithread>() {
            assert!(unsafe { mt.GetMultithreadProtected() }.as_bool());
        }
        let src0 = create_test_texture(&device, 640, 360, DXGI_FORMAT_B8G8R8A8_UNORM);
        let src1 = create_test_texture(&device, 640, 360, DXGI_FORMAT_B8G8R8A8_UNORM);
        let out0 = conv.convert_bgra_to_nv12_slot(0, &src0, 640, 360).expect("slot 0 blt");
        let out1 = conv.convert_bgra_to_nv12_slot(1, &src1, 640, 360).expect("slot 1 blt");
        assert_ne!(out0.as_raw(), out1.as_raw(), "ring slots must own distinct VRAM textures");
        for tex in [&out0, &out1] {
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            unsafe { tex.GetDesc(&mut desc) };
            assert_eq!(desc.Format, DXGI_FORMAT_NV12);
            assert_eq!((desc.Width, desc.Height), (640, 360));
        }
        assert!(conv.convert_bgra_to_nv12_slot(2, &src0, 640, 360).is_err());
    }

    #[test]
    fn gpu_converter_caches_up_to_8_rotating_input_views() {
        let Some(device) = create_test_video_device() else { return; };
        let mut conv = D3D11Nv12Converter::new(device.clone(), 640, 360, 640, 360).expect("init");
        let textures: Vec<_> = (0..10).map(|_| create_test_texture(&device, 640, 360, DXGI_FORMAT_B8G8R8A8_UNORM)).collect();
        for tex in &textures[..4] {
            conv.convert_bgra_to_nv12(tex, 640, 360).expect("blt");
        }
        assert_eq!(conv.cached_inputs.len(), 4);
        for tex in &textures[..4] {
            conv.convert_bgra_to_nv12(tex, 640, 360).expect("cached blt");
        }
        assert_eq!(conv.cached_inputs.len(), 4);
        for tex in &textures[4..] {
            conv.convert_bgra_to_nv12(tex, 640, 360).expect("evict blt");
        }
        assert_eq!(conv.cached_inputs.len(), 8);
    }
}
