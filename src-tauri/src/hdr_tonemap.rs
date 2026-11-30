use std::sync::OnceLock;

/// Precomputed IEEE-754 binary16 (f16) bits -> f32 lookup table (65,536 entries).
static F16_LUT: OnceLock<Vec<f32>> = OnceLock::new();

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

#[inline]
fn linear_to_srgb_u8(linear: f32) -> u8 {
    let c = linear.clamp(0.0, 1.0);
    let srgb = if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    (srgb * 255.0 + 0.5).clamp(0.0, 255.0) as u8
}

/// Narkowicz ACES filmic curve compressing HDR headroom cleanly without clipping highlights.
#[inline]
fn aces_filmic(x: f32) -> f32 {
    let v = x.max(0.0);
    ((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14)).clamp(0.0, 1.0)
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
    let inv_scale = 1.0 / white_scale.max(0.8);
    let avg_hi = sample_peak_luminance(src, lut, inv_scale);
    let exposure = 0.85 / (1.0 + 0.22 * (avg_hi - 1.6).clamp(0.0, 4.0));

    let pixel_count = src.len() / 8;
    out.resize(pixel_count * 4, 255);

    for (i, chunk) in src.chunks_exact(8).enumerate() {
        let r_raw = lut[u16::from_le_bytes([chunk[0], chunk[1]]) as usize] * inv_scale;
        let g_raw = lut[u16::from_le_bytes([chunk[2], chunk[3]]) as usize] * inv_scale;
        let b_raw = lut[u16::from_le_bytes([chunk[4], chunk[5]]) as usize] * inv_scale;

        let r = if r_raw.is_finite() && r_raw > 0.0 { r_raw } else { 0.0 };
        let g = if g_raw.is_finite() && g_raw > 0.0 { g_raw } else { 0.0 };
        let b = if b_raw.is_finite() && b_raw > 0.0 { b_raw } else { 0.0 };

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

        let dst = &mut out[i * 4..i * 4 + 4];
        dst[0] = linear_to_srgb_u8(ro);
        dst[1] = linear_to_srgb_u8(go);
        dst[2] = linear_to_srgb_u8(bo);
        dst[3] = 255;
    }
    true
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
