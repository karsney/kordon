//! GPU HLSL tonemapper converting WGC `R16G16B16A16_FLOAT` scRGB textures to SDR `B8G8R8A8_UNORM`.

use std::ffi::c_void;
use std::mem::size_of;

use windows::core::{s, Interface, PCSTR};
use windows::Win32::Graphics::Direct3D::Fxc::D3DCompile;
use windows::Win32::Graphics::Direct3D::{ID3DBlob, D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST};
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Buffer, ID3D11Device, ID3D11DeviceContext, ID3D11PixelShader, ID3D11RenderTargetView,
    ID3D11Resource, ID3D11ShaderResourceView, ID3D11Texture2D, ID3D11VertexShader,
    D3D11_BIND_CONSTANT_BUFFER, D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE,
    D3D11_BUFFER_DESC, D3D11_SUBRESOURCE_DATA, D3D11_TEXTURE2D_DESC, D3D11_USAGE,
    D3D11_USAGE_DEFAULT, D3D11_VIEWPORT,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_SAMPLE_DESC,
};

const MAX_CACHED_SRVS: usize = 8;
const DEFAULT_EXPOSURE: f32 = 0.85;

const VS_SRC: &str = r#"
struct VSOut { float4 pos : SV_Position; };
VSOut vs_main(uint vid : SV_VertexID) {
    VSOut o;
    float2 uv = float2((vid << 1) & 2, vid & 2);
    o.pos = float4(uv * float2(2.0, -2.0) + float2(-1.0, 1.0), 0.0, 1.0);
    return o;
}
"#;

const PS_SRC: &str = r#"
cbuffer Params : register(b0) { float4 u_params; };
Texture2D<float4> srcTex : register(t0);
struct PSIn { float4 pos : SV_Position; };
float4 ps_main(PSIn input) : SV_Target {
    float3 rgb = srcTex.Load(int3(int2(input.pos.xy), 0)).rgb;
    rgb = (isnan(rgb) || isinf(rgb)) ? float3(0.0, 0.0, 0.0) : max(rgb, 0.0);
    rgb *= u_params.x;
    float lum = dot(rgb, float3(0.2126, 0.7152, 0.0722));
    if (lum > 1e-5) {
        float x = max(lum * u_params.y, 0.0);
        float mapped_lum = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
        rgb *= (mapped_lum / lum);
        float max_c = max(rgb.r, max(rgb.g, rgb.b));
        if (max_c > 1.0) {
            float mix_f = clamp((max_c - 1.0) / max_c, 0.0, 0.85);
            rgb = lerp(rgb / max_c, float3(mapped_lum, mapped_lum, mapped_lum), mix_f);
        }
    } else {
        rgb = float3(0.0, 0.0, 0.0);
    }
    float3 c = clamp(rgb, 0.0, 1.0);
    float3 srgb = (c <= 0.0031308) ? (c * 12.92) : (1.055 * pow(max(c, 1e-6), 1.0 / 2.4) - 0.055);
    return float4(srgb, 1.0);
}
"#;

fn blob_bytes(blob: &ID3DBlob) -> &[u8] {
    unsafe { std::slice::from_raw_parts(blob.GetBufferPointer() as *const u8, blob.GetBufferSize()) }
}

fn compile_hlsl(source: &str, entry: PCSTR, target: PCSTR) -> Result<ID3DBlob, String> {
    let (mut blob, mut err_blob): (Option<ID3DBlob>, Option<ID3DBlob>) = (None, None);
    let res = unsafe {
        D3DCompile(
            source.as_ptr().cast(), source.len(), None, None, None, entry, target,
            0, 0, &mut blob, Some(&mut err_blob),
        )
    };
    if let Err(e) = res {
        let msg = err_blob.map(|b| String::from_utf8_lossy(blob_bytes(&b)).into_owned()).unwrap_or_default();
        return Err(format!("D3DCompile failed ({e}): {msg}"));
    }
    blob.ok_or_else(|| "D3DCompile returned null blob".to_string())
}

fn create_tex_2d(
    device: &ID3D11Device,
    w: u32,
    h: u32,
    format: DXGI_FORMAT,
    usage: D3D11_USAGE,
    bind_flags: u32,
    cpu_flags: u32,
    init: Option<&D3D11_SUBRESOURCE_DATA>,
) -> Result<ID3D11Texture2D, String> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w, Height: h, MipLevels: 1, ArraySize: 1, Format: format,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: usage, BindFlags: bind_flags, CPUAccessFlags: cpu_flags, MiscFlags: 0,
    };
    let mut tex: Option<ID3D11Texture2D> = None;
    unsafe { device.CreateTexture2D(&desc, init.map(|d| d as *const _), Some(&mut tex)) }
        .map_err(|e| format!("CreateTexture2D ({w}x{h}) failed: {e}"))?;
    tex.ok_or_else(|| "CreateTexture2D returned null".to_string())
}

/// GPU shader tonemapper converting scRGB `R16G16B16A16_FLOAT` into SDR `B8G8R8A8_UNORM`.
pub struct D3D11HdrTonemapper {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    vs: ID3D11VertexShader,
    ps: ID3D11PixelShader,
    cbuffer: ID3D11Buffer,
    last_inv_white_scale: Option<f32>,
    out_target: Option<(u32, u32, ID3D11Texture2D, ID3D11RenderTargetView)>,
    copy_fallback: Option<(u32, u32, ID3D11Texture2D, ID3D11ShaderResourceView)>,
    cached_srvs: Vec<(usize, ID3D11ShaderResourceView)>,
}

impl D3D11HdrTonemapper {
    pub fn new(device: ID3D11Device, context: ID3D11DeviceContext) -> Result<Self, String> {
        let vs_blob = compile_hlsl(VS_SRC, s!("vs_main"), s!("vs_4_0"))?;
        let ps_blob = compile_hlsl(PS_SRC, s!("ps_main"), s!("ps_4_0"))?;
        let mut vs: Option<ID3D11VertexShader> = None;
        unsafe { device.CreateVertexShader(blob_bytes(&vs_blob), None, Some(&mut vs)) }
            .map_err(|e| format!("CreateVertexShader failed: {e}"))?;
        let vs = vs.ok_or_else(|| "CreateVertexShader returned null".to_string())?;
        let mut ps: Option<ID3D11PixelShader> = None;
        unsafe { device.CreatePixelShader(blob_bytes(&ps_blob), None, Some(&mut ps)) }
            .map_err(|e| format!("CreatePixelShader failed: {e}"))?;
        let ps = ps.ok_or_else(|| "CreatePixelShader returned null".to_string())?;

        let cb_desc = D3D11_BUFFER_DESC {
            ByteWidth: size_of::<[f32; 4]>() as u32,
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
            ..Default::default()
        };
        let mut cbuffer: Option<ID3D11Buffer> = None;
        unsafe { device.CreateBuffer(&cb_desc, None, Some(&mut cbuffer)) }
            .map_err(|e| format!("CreateBuffer (tonemap cbuffer) failed: {e}"))?;
        let cbuffer = cbuffer.ok_or_else(|| "CreateBuffer returned null".to_string())?;

        Ok(Self {
            device, context, vs, ps, cbuffer,
            last_inv_white_scale: None, out_target: None, copy_fallback: None,
            cached_srvs: Vec::with_capacity(MAX_CACHED_SRVS),
        })
    }

    pub fn tonemap_to_bgra8(
        &mut self,
        src_tex: &ID3D11Texture2D,
        src_w: u32,
        src_h: u32,
        white_scale: f32,
    ) -> Result<ID3D11Texture2D, String> {
        if src_w == 0 || src_h == 0 {
            return Err(format!("Invalid HDR source dimensions: {src_w}x{src_h}"));
        }
        let inv_white_scale = 1.0 / white_scale.max(0.8);
        if self.last_inv_white_scale != Some(inv_white_scale) {
            let params = [inv_white_scale, DEFAULT_EXPOSURE, 0.0_f32, 0.0_f32];
            unsafe { self.context.UpdateSubresource(&self.cbuffer, 0, None, params.as_ptr() as *const c_void, 0, 0); }
            self.last_inv_white_scale = Some(inv_white_scale);
        }

        self.ensure_output_target(src_w, src_h)?;
        let srv = self.resolve_source_srv(src_tex, src_w, src_h)?;
        let (_, _, out_tex, rtv) = self.out_target.as_ref().expect("output target initialized");
        let vp = D3D11_VIEWPORT {
            TopLeftX: 0.0, TopLeftY: 0.0, Width: src_w as f32, Height: src_h as f32,
            MinDepth: 0.0, MaxDepth: 1.0,
        };
        unsafe {
            self.context.PSSetShaderResources(0, Some(&[None]));
            self.context.OMSetRenderTargets(Some(&[Some(rtv.clone())]), None);
            self.context.IASetInputLayout(None);
            self.context.IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            self.context.VSSetShader(&self.vs, None);
            self.context.PSSetShader(&self.ps, None);
            self.context.PSSetConstantBuffers(0, Some(&[Some(self.cbuffer.clone())]));
            self.context.PSSetShaderResources(0, Some(&[Some(srv)]));
            self.context.OMSetBlendState(None, None, 0xffff_ffff);
            self.context.OMSetDepthStencilState(None, 0);
            self.context.RSSetState(None);
            self.context.RSSetViewports(Some(&[vp]));
            self.context.Draw(3, 0);
            self.context.PSSetShaderResources(0, Some(&[None]));
            self.context.OMSetRenderTargets(None, None);
        }
        Ok(out_tex.clone())
    }

    fn ensure_output_target(&mut self, w: u32, h: u32) -> Result<(), String> {
        if matches!(&self.out_target, Some((ow, oh, _, _)) if *ow == w && *oh == h) {
            return Ok(());
        }
        let tex = create_tex_2d(
            &self.device, w, h, DXGI_FORMAT_B8G8R8A8_UNORM, D3D11_USAGE_DEFAULT,
            (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32, 0, None,
        )?;
        let res: ID3D11Resource = tex.cast().map_err(|e| format!("Cast ID3D11Resource failed: {e}"))?;
        let mut rtv: Option<ID3D11RenderTargetView> = None;
        unsafe { self.device.CreateRenderTargetView(&res, None, Some(&mut rtv)) }
            .map_err(|e| format!("CreateRenderTargetView failed: {e}"))?;
        let rtv = rtv.ok_or_else(|| "CreateRenderTargetView returned null".to_string())?;
        self.out_target = Some((w, h, tex, rtv));
        Ok(())
    }

    fn resolve_source_srv(&mut self, src_tex: &ID3D11Texture2D, src_w: u32, src_h: u32) -> Result<ID3D11ShaderResourceView, String> {
        let ptr = src_tex.as_raw() as usize;
        if let Some((_, srv)) = self.cached_srvs.iter().find(|(p, _)| *p == ptr) {
            return Ok(srv.clone());
        }
        let res: ID3D11Resource = src_tex.cast().map_err(|e| format!("Source lacks ID3D11Resource: {e}"))?;
        let mut srv: Option<ID3D11ShaderResourceView> = None;
        if unsafe { self.device.CreateShaderResourceView(&res, None, Some(&mut srv)) }.is_ok() {
            if let Some(srv) = srv {
                if self.cached_srvs.len() >= MAX_CACHED_SRVS { self.cached_srvs.remove(0); }
                self.cached_srvs.push((ptr, srv.clone()));
                return Ok(srv);
            }
        }
        // WGC textures without D3D11_BIND_SHADER_RESOURCE fall back to a VRAM CopyResource texture.
        if !matches!(&self.copy_fallback, Some((cw, ch, _, _)) if *cw == src_w && *ch == src_h) {
            let copy_tex = create_tex_2d(
                &self.device, src_w, src_h, DXGI_FORMAT_R16G16B16A16_FLOAT,
                D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE.0 as u32, 0, None,
            )?;
            let copy_res: ID3D11Resource = copy_tex.cast().map_err(|e| format!("Cast copy res: {e}"))?;
            let mut copy_srv: Option<ID3D11ShaderResourceView> = None;
            unsafe { self.device.CreateShaderResourceView(&copy_res, None, Some(&mut copy_srv)) }
                .map_err(|e| format!("CreateShaderResourceView (fallback) failed: {e}"))?;
            self.copy_fallback = Some((src_w, src_h, copy_tex, copy_srv.ok_or_else(|| "Fallback SRV null".to_string())?));
        }
        let (_, _, copy_tex, copy_srv) = self.copy_fallback.as_ref().expect("fallback initialized");
        let copy_res: ID3D11Resource = copy_tex.cast().map_err(|e| format!("Cast copy res: {e}"))?;
        unsafe { self.context.CopyResource(&copy_res, &res) };
        Ok(copy_srv.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Foundation::HMODULE;
    use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP, D3D_FEATURE_LEVEL_11_0};
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_USAGE_STAGING,
    };

    fn create_test_device() -> Option<(ID3D11Device, ID3D11DeviceContext)> {
        let levels = [D3D_FEATURE_LEVEL_11_0];
        for driver in [D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP] {
            let (mut dev, mut ctx) = (None, None);
            if unsafe {
                D3D11CreateDevice(None, driver, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&levels), D3D11_SDK_VERSION, Some(&mut dev), None, Some(&mut ctx))
            }.is_ok() {
                if let (Some(d), Some(c)) = (dev, ctx) { return Some((d, c)); }
            }
        }
        None
    }

    fn f32_to_f16_bits(val: f32) -> u16 {
        if val.is_nan() { return 0x7e00; }
        let (b, sign) = (val.to_bits(), ((val.to_bits() >> 16) & 0x8000) as u16);
        let exp = ((b >> 23) & 0xff) as i32 - 127 + 15;
        let mant = (b & 0x007f_ffff) >> 13;
        if exp <= 0 { sign } else if exp >= 31 { sign | 0x7c00 } else { sign | ((exp as u16) << 10) | (mant as u16) }
    }

    fn make_rgba16f_tex(dev: &ID3D11Device, w: u32, h: u32, bind_flags: u32, pixels: &[[f32; 4]]) -> ID3D11Texture2D {
        let raw: Vec<u16> = pixels.iter().flat_map(|p| p.map(f32_to_f16_bits)).collect();
        let init = D3D11_SUBRESOURCE_DATA { pSysMem: raw.as_ptr().cast(), SysMemPitch: w * 8, SysMemSlicePitch: 0 };
        create_tex_2d(dev, w, h, DXGI_FORMAT_R16G16B16A16_FLOAT, D3D11_USAGE_DEFAULT, bind_flags, 0, Some(&init)).unwrap()
    }

    fn readback_bgra8(dev: &ID3D11Device, ctx: &ID3D11DeviceContext, tex: &ID3D11Texture2D, w: u32, h: u32) -> Vec<[u8; 4]> {
        let stg = create_tex_2d(dev, w, h, DXGI_FORMAT_B8G8R8A8_UNORM, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ.0 as u32, None).unwrap();
        let (dst_res, src_res): (ID3D11Resource, ID3D11Resource) = (stg.cast().unwrap(), tex.cast().unwrap());
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            ctx.CopyResource(&dst_res, &src_res);
            ctx.Map(&dst_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).expect("map");
        }
        let mut out = Vec::with_capacity((w * h) as usize);
        for y in 0..h as usize {
            let row = unsafe { std::slice::from_raw_parts((mapped.pData as *const u8).add(y * mapped.RowPitch as usize), (w * 4) as usize) };
            for px in row.chunks_exact(4) { out.push([px[0], px[1], px[2], px[3]]); }
        }
        unsafe { ctx.Unmap(&dst_res, 0) };
        out
    }

    #[test]
    fn gpu_hdr_tonemap_produces_bright_non_black_sdr_pixels() {
        let Some((dev, ctx)) = create_test_device() else { return; };
        let mut tm = D3D11HdrTonemapper::new(dev.clone(), ctx.clone()).expect("tonemapper init");
        let mut pixels = vec![[0.0f32; 4]; 64 * 64];
        for y in 0..64 {
            for x in 0..64 {
                pixels[y * 64 + x] = match (y / 16, x / 32) {
                    (0, _) => [3.0, 3.0, 3.0, 1.0],
                    (1, _) => [8.0, 8.0, 8.0, 1.0],
                    (2, _) => [6.0, 0.2, 0.2, 1.0],
                    (_, 0) => [0.1, 0.1, 0.1, 1.0],
                    _ if x < 48 => [f32::NAN, f32::NAN, f32::NAN, 1.0],
                    _ => [-5.0, -5.0, -5.0, 1.0],
                };
            }
        }
        let src = make_rgba16f_tex(&dev, 64, 64, D3D11_BIND_SHADER_RESOURCE.0 as u32, &pixels);
        let out_tex = tm.tonemap_to_bgra8(&src, 64, 64, 3.0).expect("tonemap");
        let out = readback_bgra8(&dev, &ctx, &out_tex, 64, 64);
        let (white, hdr, red, dark) = (out[0], out[16 * 64], out[32 * 64], out[48 * 64]);
        assert!(white[0] > 180 && white[1] > 180 && white[2] > 180 && white[3] == 255, "white={white:?}");
        assert!(hdr[0] >= white[0] && hdr[1] >= white[1] && hdr[2] >= white[2], "hdr={hdr:?} white={white:?}");
        assert!(red[2] > 180 && red[0] < 170 && red[2] > red[0] + 60, "red={red:?}");
        assert!(dark[0] > 0 && dark[0] < white[0], "dark={dark:?}");
        assert_eq!(out[48 * 64 + 32], [0, 0, 0, 255]);
        assert_eq!(out[48 * 64 + 50], [0, 0, 0, 255]);
    }

    #[test]
    fn gpu_hdr_tonemap_handles_source_without_srv_bind_flag() {
        let Some((dev, ctx)) = create_test_device() else { return; };
        let mut tm = D3D11HdrTonemapper::new(dev.clone(), ctx.clone()).expect("tonemapper init");
        let src = make_rgba16f_tex(&dev, 64, 64, 0, &vec![[3.0f32, 3.0, 3.0, 1.0]; 64 * 64]);
        let out_tex = tm.tonemap_to_bgra8(&src, 64, 64, 3.0).expect("tonemap via copy fallback");
        let out = readback_bgra8(&dev, &ctx, &out_tex, 64, 64);
        assert!(out.iter().all(|p| p[0] > 180 && p[1] > 180 && p[2] > 180 && p[3] == 255));
    }
}
