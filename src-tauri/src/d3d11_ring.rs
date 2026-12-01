//! 2-slot NV12 VRAM ring helpers and D3D11 multithread setup for zero-copy capture.

use windows::Win32::Graphics::Direct3D10::ID3D10Multithread;
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Device, ID3D11Resource, ID3D11Texture2D, ID3D11VideoDevice, ID3D11VideoProcessor,
    ID3D11VideoProcessorEnumerator, ID3D11VideoProcessorOutputView, D3D11_BIND_RENDER_TARGET,
    D3D11_BIND_SHADER_RESOURCE, D3D11_TEX2D_VPOV, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT,
    D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE, D3D11_VIDEO_PROCESSOR_CONTENT_DESC,
    D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0,
    D3D11_VIDEO_USAGE_PLAYBACK_NORMAL, D3D11_VPOV_DIMENSION_TEXTURE2D,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_NV12, DXGI_RATIONAL, DXGI_SAMPLE_DESC};
use windows_core::Interface;

/// Enables D3D11 multithread protection so producer blts and MF encoding share one device safely.
pub fn enable_multithread_protection(device: &ID3D11Device) {
    if let Ok(mt) = device.cast::<ID3D10Multithread>() {
        unsafe {
            let _ = mt.SetMultithreadProtected(true);
        }
    }
}

pub fn create_nv12_texture(
    device: &ID3D11Device,
    width: u32,
    height: u32,
) -> Result<ID3D11Texture2D, String> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_NV12,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
        CPUAccessFlags: 0,
        MiscFlags: 0,
    };
    let mut tex: Option<ID3D11Texture2D> = None;
    unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex)) }
        .map_err(|e| format!("CreateTexture2D (NV12 {width}x{height}) failed: {e}"))?;
    tex.ok_or_else(|| "CreateTexture2D returned null NV12 texture".to_string())
}

pub fn create_processor_pair(
    video_device: &ID3D11VideoDevice,
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
) -> Result<(ID3D11VideoProcessorEnumerator, ID3D11VideoProcessor), String> {
    let content_desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
        InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
        InputFrameRate: DXGI_RATIONAL {
            Numerator: 60,
            Denominator: 1,
        },
        InputWidth: src_w,
        InputHeight: src_h,
        OutputFrameRate: DXGI_RATIONAL {
            Numerator: 60,
            Denominator: 1,
        },
        OutputWidth: dst_w,
        OutputHeight: dst_h,
        Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
    };
    let enumerator = unsafe { video_device.CreateVideoProcessorEnumerator(&content_desc) }
        .map_err(|e| format!("CreateVideoProcessorEnumerator failed: {e}"))?;
    let processor = unsafe { video_device.CreateVideoProcessor(&enumerator, 0) }
        .map_err(|e| format!("CreateVideoProcessor failed: {e}"))?;
    Ok((enumerator, processor))
}

pub fn create_output_view(
    video_device: &ID3D11VideoDevice,
    enumerator: &ID3D11VideoProcessorEnumerator,
    nv12_tex: &ID3D11Texture2D,
) -> Result<ID3D11VideoProcessorOutputView, String> {
    let res: ID3D11Resource = nv12_tex
        .cast()
        .map_err(|e| format!("NV12 texture lacks ID3D11Resource: {e}"))?;
    let desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
        ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
        Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 {
            Texture2D: D3D11_TEX2D_VPOV { MipSlice: 0 },
        },
    };
    let mut view: Option<ID3D11VideoProcessorOutputView> = None;
    unsafe { video_device.CreateVideoProcessorOutputView(&res, enumerator, &desc, Some(&mut view)) }
        .map_err(|e| format!("CreateVideoProcessorOutputView failed: {e}"))?;
    view.ok_or_else(|| "CreateVideoProcessorOutputView returned null".to_string())
}

pub fn create_nv12_ring(
    device: &ID3D11Device,
    video_device: &ID3D11VideoDevice,
    enumerator: &ID3D11VideoProcessorEnumerator,
    dst_w: u32,
    dst_h: u32,
) -> Result<([ID3D11Texture2D; 2], [ID3D11VideoProcessorOutputView; 2]), String> {
    let tex0 = create_nv12_texture(device, dst_w, dst_h)?;
    let tex1 = create_nv12_texture(device, dst_w, dst_h)?;
    let view0 = create_output_view(video_device, enumerator, &tex0)?;
    let view1 = create_output_view(video_device, enumerator, &tex1)?;
    Ok(([tex0, tex1], [view0, view1]))
}

pub fn rebuild_ring_output_views(
    video_device: &ID3D11VideoDevice,
    enumerator: &ID3D11VideoProcessorEnumerator,
    textures: &[ID3D11Texture2D; 2],
) -> Result<[ID3D11VideoProcessorOutputView; 2], String> {
    let view0 = create_output_view(video_device, enumerator, &textures[0])?;
    let view1 = create_output_view(video_device, enumerator, &textures[1])?;
    Ok([view0, view1])
}
