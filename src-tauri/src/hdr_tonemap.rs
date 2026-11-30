use std::sync::OnceLock;

/// Precomputed IEEE-754 binary16 (f16) bits -> f32 lookup table (65,536 entries).
static F16_LUT: OnceLock<Vec<f32>> = OnceLock::new();
/// Precomputed linear [0, 1] -> sRGB u8 lookup table (8,192 entries, <= 1 LSB error).
const SRGB_LUT_LEN: usize = 8192;
static SRGB_LUT: OnceLock<Vec<u8>> = OnceLock::new();

fn f16_bits_to_f32(bits: u16) -> f32 {
    let sign = ((bits >> 15) & 1) as u32;
    let exp = ((bits >> 10) & 0x1f) as u32;
    let mant = (bits & 0x03ff) as u32;

    let f_bits = if exp == 0 {
        if mant == 0 {
            sign << 31
        } else {
            let mut e = 127u32 - 14;
            let mut m = mant;
            while (m & 0x0400) == 0 {
                m <<= 1;
                e -= 1;
            }
            m &= 0x03ff;
            (sign << 31) | (e << 23) | (m << 13)
        }
    } else if exp == 31 {
        (sign << 31) | (0xff << 23) | (mant << 13)
    } else {
        (sign << 31) | ((exp + (127 - 15)) << 23) | (mant << 13)
    };
    f32::from_bits(f_bits)
}

fn f16_lut() -> &'static [f32] {
    F16_LUT.get_or_init(|| (0..=65535u16).map(f16_bits_to_f32).collect())
}

fn srgb_lut() -> &'static [u8] {
    SRGB_LUT.get_or_init(|| {
        let max_idx = (SRGB_LUT_LEN - 1) as f32;
        (0..SRGB_LUT_LEN)
            .map(|i| {
                let c = i as f32 / max_idx;
                let srgb = if c <= 0.0031308 {
                    c * 12.92
                } else {
                    1.055 * c.powf(1.0 / 2.4) - 0.055
                };
                (srgb * 255.0 + 0.5).clamp(0.0, 255.0) as u8
            })
            .collect()
    })
}

#[inline]
fn linear_to_srgb_u8(linear: f32, srgb: &[u8]) -> u8 {
    let c = linear.clamp(0.0, 1.0);
    let idx = (c * (SRGB_LUT_LEN - 1) as f32 + 0.5) as usize;
    srgb[idx]
}

/// Narkowicz ACES filmic curve compressing HDR headroom cleanly without clipping highlights.
#[inline]
fn aces_filmic(x: f32) -> f32 {
    let v = x.max(0.0);
    ((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14)).clamp(0.0, 1.0)
}

#[inline]
fn read_linear_rgb(src: &[u8], off: usize, lut: &[f32], inv_scale: f32) -> (f32, f32, f32) {
    let r = lut[u16::from_le_bytes([src[off], src[off + 1]]) as usize] * inv_scale;
    let g = lut[u16::from_le_bytes([src[off + 2], src[off + 3]]) as usize] * inv_scale;
    let b = lut[u16::from_le_bytes([src[off + 4], src[off + 5]]) as usize] * inv_scale;
    (
        if r.is_finite() && r > 0.0 { r } else { 0.0 },
        if g.is_finite() && g > 0.0 { g } else { 0.0 },
        if b.is_finite() && b > 0.0 { b } else { 0.0 },
    )
}

#[inline]
fn tonemap_pixel(r: f32, g: f32, b: f32, exposure: f32, srgb: &[u8]) -> [u8; 4] {
    let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let (ro, go, bo) = if lum > 1e-5 {
        let mapped_lum = aces_filmic(lum * exposure);
        let scale = mapped_lum / lum;
        let mut rs = r * scale;
        let mut gs = g * scale;
        let mut bs = b * scale;
        // Desaturate gently if any primary exceeds 1.0 rather than clipping hues
        let max_c = rs.max(gs).max(bs);
        if max_c > 1.0 {
            let mix = ((max_c - 1.0) / max_c).clamp(0.0, 0.85);
            rs = (rs / max_c) * (1.0 - mix) + mapped_lum * mix;
            gs = (gs / max_c) * (1.0 - mix) + mapped_lum * mix;
            bs = (bs / max_c) * (1.0 - mix) + mapped_lum * mix;
        }
        (rs, gs, bs)
    } else {
        (0.0, 0.0, 0.0)
    };

    [
        linear_to_srgb_u8(ro, srgb),
        linear_to_srgb_u8(go, srgb),
        linear_to_srgb_u8(bo, srgb),
        255,
    ]
}

fn sample_peak_luminance(src: &[u8], lut: &[f32], inv_scale: f32) -> f32 {
    let pixel_count = src.len() / 8;
    let step = (pixel_count / 512).max(1);
    let mut max_lum = 0.0f32;
    let mut hi_count = 0u32;
    let mut sum_hi = 0.0f32;
    let mut i = 0usize;
    while i < pixel_count {
        let off = i * 8;
        let r = (lut[u16::from_le_bytes([src[off], src[off + 1]]) as usize] * inv_scale).max(0.0);
        let g = (lut[u16::from_le_bytes([src[off + 2], src[off + 3]]) as usize] * inv_scale).max(0.0);
        let b = (lut[u16::from_le_bytes([src[off + 4], src[off + 5]]) as usize] * inv_scale).max(0.0);
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if lum.is_finite() {
            if lum > max_lum {
                max_lum = lum;
            }
            if lum > 1.35 {
                hi_count += 1;
                sum_hi += lum;
            }
        }
        i += step;
    }
    if hi_count >= 12 {
        (sum_hi / hi_count as f32).min(max_lum)
    } else {
        1.0
    }
}

/// Converts a Windows WGC `Rgba16F` scRGB HDR buffer into SDR `Rgba8` bytes using
/// luminance-preserving ACES filmic rolloff and gentle peak adaptation.
pub fn tonemap_rgba16f_to_rgba8(src: &[u8], white_scale: f32, out: &mut Vec<u8>) -> bool {
    if src.len() < 8 || src.len() % 8 != 0 {
        return false;
    }
    let lut = f16_lut();
    let srgb = srgb_lut();
    let inv_scale = 1.0 / white_scale.max(0.8);
    let avg_hi = sample_peak_luminance(src, lut, inv_scale);
    let exposure = 0.85 / (1.0 + 0.22 * (avg_hi - 1.6).clamp(0.0, 4.0));

    let pixel_count = src.len() / 8;
    out.resize(pixel_count * 4, 255);

    for (chunk, dst) in src.chunks_exact(8).zip(out.chunks_exact_mut(4)) {
        let (r, g, b) = read_linear_rgb(chunk, 0, lut, inv_scale);
        dst.copy_from_slice(&tonemap_pixel(r, g, b, exposure, srgb));
    }
    true
}

#[derive(Clone, Copy)]
struct ScaledTonemapCtx<'a> {
    src: &'a [u8],
    src_h: usize,
    src_stride: usize,
    dst_w: usize,
    scale_y: f32,
    max_sy: f32,
    x_taps: &'a [(usize, usize, f32)],
    lut: &'a [f32],
    srgb: &'a [u8],
    inv_scale: f32,
    exposure: f32,
}

impl ScaledTonemapCtx<'_> {
    fn process_band(&self, start_dy: usize, band: &mut [u8]) {
        for (local_dy, dst_row) in band.chunks_exact_mut(self.dst_w * 4).enumerate() {
            let dy = start_dy + local_dy;
            let sy = ((dy as f32 + 0.5) * self.scale_y - 0.5).clamp(0.0, self.max_sy);
            let y0 = sy as usize;
            let y1 = (y0 + 1).min(self.src_h - 1);
            let wy = sy - y0 as f32;
            let wy0 = 1.0 - wy;
            let row0 = &self.src[y0 * self.src_stride..(y0 + 1) * self.src_stride];
            let row1 = &self.src[y1 * self.src_stride..(y1 + 1) * self.src_stride];

            for (&(x0_off, x1_off, wx), dst_px) in self.x_taps.iter().zip(dst_row.chunks_exact_mut(4)) {
                let wx0 = 1.0 - wx;
                let (r00, g00, b00) = read_linear_rgb(row0, x0_off, self.lut, self.inv_scale);
                let (r01, g01, b01) = read_linear_rgb(row0, x1_off, self.lut, self.inv_scale);
                let (r10, g10, b10) = read_linear_rgb(row1, x0_off, self.lut, self.inv_scale);
                let (r11, g11, b11) = read_linear_rgb(row1, x1_off, self.lut, self.inv_scale);

                let r = (r00 * wx0 + r01 * wx) * wy0 + (r10 * wx0 + r11 * wx) * wy;
                let g = (g00 * wx0 + g01 * wx) * wy0 + (g10 * wx0 + g11 * wx) * wy;
                let b = (b00 * wx0 + b01 * wx) * wy0 + (b10 * wx0 + b11 * wx) * wy;
                dst_px.copy_from_slice(&tonemap_pixel(r, g, b, self.exposure, self.srgb));
            }
        }
    }
}

/// Downscales `Rgba16F` in linear space directly to the target `(dst_w, dst_h)` dimensions
/// before tonemapping so full-resolution HDR buffers are never tonemapped and resized twice.
pub fn tonemap_rgba16f_to_rgba8_scaled(
    src_w: u32,
    src_h: u32,
    src: &[u8],
    max_w: u32,
    max_h: u32,
    white_scale: f32,
    out: &mut Vec<u8>,
) -> Option<(u32, u32)> {
    if src_w < 2 || src_h < 2 {
        return None;
    }
    let expected_len = (src_w as usize) * (src_h as usize) * 8;
    if src.len() < expected_len {
        return None;
    }
    let src_slice = &src[..expected_len];
    let (dst_w, dst_h) = crate::capture::compute_target_dims(src_w, src_h, max_w, max_h);
    if dst_w == src_w && dst_h == src_h {
        if tonemap_rgba16f_to_rgba8(src_slice, white_scale, out) {
            return Some((dst_w, dst_h));
        }
        return None;
    }

    let lut = f16_lut();
    let srgb = srgb_lut();
    let inv_scale = 1.0 / white_scale.max(0.8);
    let avg_hi = sample_peak_luminance(src_slice, lut, inv_scale);
    let exposure = 0.85 / (1.0 + 0.22 * (avg_hi - 1.6).clamp(0.0, 4.0));

    let src_w_usize = src_w as usize;
    let src_h_usize = src_h as usize;
    let dst_w_usize = dst_w as usize;
    let dst_h_usize = dst_h as usize;
    let scale_x = src_w as f32 / dst_w as f32;
    let max_sx = (src_w_usize - 1) as f32;
    let x_taps: Vec<(usize, usize, f32)> = (0..dst_w_usize)
        .map(|dx| {
            let sx = ((dx as f32 + 0.5) * scale_x - 0.5).clamp(0.0, max_sx);
            let x0 = sx as usize;
            let x1 = (x0 + 1).min(src_w_usize - 1);
            (x0 * 8, x1 * 8, sx - x0 as f32)
        })
        .collect();

    let ctx = ScaledTonemapCtx {
        src: src_slice,
        src_h: src_h_usize,
        src_stride: src_w_usize * 8,
        dst_w: dst_w_usize,
        scale_y: src_h as f32 / dst_h as f32,
        max_sy: (src_h_usize - 1) as f32,
        x_taps: &x_taps,
        lut,
        srgb,
        inv_scale,
        exposure,
    };

    out.resize(dst_w_usize * dst_h_usize * 4, 255);
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1).clamp(1, 6);
    let row_bytes = dst_w_usize * 4;
    if workers <= 1 || dst_w_usize * dst_h_usize < 65_536 || dst_h_usize < workers {
        ctx.process_band(0, out.as_mut_slice());
    } else {
        let rows_per_band = dst_h_usize.div_ceil(workers).max(1);
        let chunk_bytes = rows_per_band * row_bytes;
        std::thread::scope(|s| {
            let mut rest = out.as_mut_slice();
            let mut start_dy = 0usize;
            while !rest.is_empty() {
                let take = rest.len().min(chunk_bytes);
                let (band, next) = rest.split_at_mut(take);
                rest = next;
                let dy = start_dy;
                start_dy += band.len() / row_bytes;
                if rest.is_empty() {
                    ctx.process_band(dy, band);
                } else {
                    s.spawn(move || ctx.process_band(dy, band));
                }
            }
        });
    }

    Some((dst_w, dst_h))
}

#[cfg(target_os = "windows")]
fn target_device_name(source_id: u32, source_kind: &str) -> Option<[u16; 32]> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, HMONITOR, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
    };
    unsafe {
        let hmon: HMONITOR = if source_kind == "monitor" {
            source_id as usize as HMONITOR
        } else {
            MonitorFromWindow(source_id as usize as _, MONITOR_DEFAULTTONEAREST)
        };
        if hmon.is_null() {
            return None;
        }
        let mut info: MONITORINFOEXW = zeroed();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmon, &mut info.monitorInfo as *mut _ as *mut _) == 0 {
            return None;
        }
        Some(info.szDevice)
    }
}

#[cfg(target_os = "windows")]
pub fn detect_hdr_for_source(source_id: u32, source_kind: &str) -> Option<f32> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Devices::Display::{
        DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig,
        DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
        DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
        DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO,
        DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_SDR_WHITE_LEVEL,
        DISPLAYCONFIG_SOURCE_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
    };

    let target_dev = target_device_name(source_id, source_kind);

    unsafe {
        let mut path_count = 0u32;
        let mut mode_count = 0u32;
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut path_count, &mut mode_count) != 0
            || path_count == 0
        {
            return None;
        }
        let mut paths: Vec<DISPLAYCONFIG_PATH_INFO> = vec![zeroed(); path_count as usize];
        let mut modes: Vec<DISPLAYCONFIG_MODE_INFO> = vec![zeroed(); mode_count as usize];
        if QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut path_count,
            paths.as_mut_ptr(),
            &mut mode_count,
            modes.as_mut_ptr(),
            std::ptr::null_mut(),
        ) != 0
        {
            return None;
        }

        let mut fallback_scale: Option<f32> = None;
        for path in &paths[..path_count as usize] {
            let mut adv: DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO = zeroed();
            adv.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
                size: size_of::<DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO>() as u32,
                adapterId: path.targetInfo.adapterId,
                id: path.targetInfo.id,
            };
            if DisplayConfigGetDeviceInfo(&mut adv.header) != 0 {
                continue;
            }
            // Bit 1 (0x02) = advancedColorEnabled
            if (adv.Anonymous.value & 0x02) == 0 {
                continue;
            }

            let mut sdr: DISPLAYCONFIG_SDR_WHITE_LEVEL = zeroed();
            sdr.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL,
                size: size_of::<DISPLAYCONFIG_SDR_WHITE_LEVEL>() as u32,
                adapterId: path.targetInfo.adapterId,
                id: path.targetInfo.id,
            };
            let scale =
                if DisplayConfigGetDeviceInfo(&mut sdr.header) == 0 && sdr.SDRWhiteLevel >= 1000 {
                    sdr.SDRWhiteLevel as f32 / 1000.0
                } else {
                    2.5
                };

            if let Some(ref wanted) = target_dev {
                let mut src_name: DISPLAYCONFIG_SOURCE_DEVICE_NAME = zeroed();
                src_name.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                    r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                    size: size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                    adapterId: path.sourceInfo.adapterId,
                    id: path.sourceInfo.id,
                };
                if DisplayConfigGetDeviceInfo(&mut src_name.header) == 0
                    && src_name.viewGdiDeviceName == *wanted
                {
                    return Some(scale);
                }
            }
            if fallback_scale.is_none() {
                fallback_scale = Some(scale);
            }
        }
        if target_dev.is_none() {
            fallback_scale
        } else {
            None
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn detect_hdr_for_source(_source_id: u32, _source_kind: &str) -> Option<f32> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f32_to_f16_bits(val: f32) -> u16 {
        let b = val.to_bits();
        let sign = ((b >> 16) & 0x8000) as u16;
        let exp = ((b >> 23) & 0xff) as i32 - 127 + 15;
        let mant = (b & 0x007f_ffff) >> 13;
        if exp <= 0 {
            sign
        } else if exp >= 31 {
            sign | 0x7c00
        } else {
            sign | ((exp as u16) << 10) | (mant as u16)
        }
    }

    fn make_rgba16f(pixels: &[(f32, f32, f32)]) -> Vec<u8> {
        let mut out = Vec::with_capacity(pixels.len() * 8);
        let one = f32_to_f16_bits(1.0).to_le_bytes();
        for &(r, g, b) in pixels {
            out.extend_from_slice(&f32_to_f16_bits(r).to_le_bytes());
            out.extend_from_slice(&f32_to_f16_bits(g).to_le_bytes());
            out.extend_from_slice(&f32_to_f16_bits(b).to_le_bytes());
            out.extend_from_slice(&one);
        }
        out
    }

    #[test]
    fn srgb_lut_matches_powf_within_one_lsb() {
        let srgb = srgb_lut();
        for step in 0..=1000 {
            let c = step as f32 / 1000.0;
            let exact = if c <= 0.0031308 {
                c * 12.92
            } else {
                1.055 * c.powf(1.0 / 2.4) - 0.055
            };
            let exact_u8 = (exact * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
            let lut_u8 = linear_to_srgb_u8(c, srgb);
            assert!(
                lut_u8.abs_diff(exact_u8) <= 1,
                "c={c}: lut={lut_u8} exact={exact_u8}"
            );
        }
    }

    #[test]
    fn scaled_tonemap_downscales_and_matches_uniform_color() {
        let src = make_rgba16f(&[(2.0, 1.0, 0.5); 16]);
        let mut full = Vec::new();
        assert!(tonemap_rgba16f_to_rgba8(&src, 2.0, &mut full));
        let mut scaled = Vec::new();
        let dims = tonemap_rgba16f_to_rgba8_scaled(4, 4, &src, 2, 2, 2.0, &mut scaled);
        assert_eq!(dims, Some((2, 2)));
        assert_eq!(scaled.len(), 2 * 2 * 4);
        assert_eq!(&scaled[0..4], &full[0..4]);
    }

    #[test]
    fn parallel_scaled_tonemap_matches_single_band() {
        let pixels: Vec<(f32, f32, f32)> = (0..(512 * 512))
            .map(|i| ((i % 97) as f32 * 0.04, (i % 53) as f32 * 0.05, (i % 31) as f32 * 0.06))
            .collect();
        let src = make_rgba16f(&pixels);
        let mut par_out = Vec::new();
        assert_eq!(
            tonemap_rgba16f_to_rgba8_scaled(512, 512, &src, 256, 256, 2.0, &mut par_out),
            Some((256, 256))
        );

        let (lut, srgb, inv_scale) = (f16_lut(), srgb_lut(), 0.5);
        let exposure = 0.85 / (1.0 + 0.22 * (sample_peak_luminance(&src, lut, inv_scale) - 1.6).clamp(0.0, 4.0));
        let scale_x = 512.0 / 256.0;
        let x_taps: Vec<_> = (0..256)
            .map(|dx| {
                let sx = ((dx as f32 + 0.5) * scale_x - 0.5).clamp(0.0, 511.0);
                let x0 = sx as usize;
                (x0 * 8, (x0 + 1).min(511) * 8, sx - x0 as f32)
            })
            .collect();
        let ctx = ScaledTonemapCtx {
            src: &src, src_h: 512, src_stride: 512 * 8, dst_w: 256,
            scale_y: 512.0 / 256.0, max_sy: 511.0, x_taps: &x_taps,
            lut, srgb, inv_scale, exposure,
        };
        let mut seq_out = vec![255u8; 256 * 256 * 4];
        ctx.process_band(0, &mut seq_out);
        assert_eq!(par_out, seq_out);
    }
}
