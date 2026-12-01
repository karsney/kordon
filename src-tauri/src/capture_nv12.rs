//! CPU RGBA downscaling and parallel BT.601 NV12 wire packet encoding.

use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{
    FilterType as FirFilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};

pub(crate) fn compute_target_dims(src_w: u32, src_h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    if max_w > 0 && max_h > 0 {
        // Match orientation so portrait displays (e.g. 1080x1920) keep native 1080x1920 at 1080p
        let (bound_w, bound_h) = if src_h > src_w && max_w > max_h {
            (max_h, max_w)
        } else {
            (max_w, max_h)
        };
        if src_w > bound_w || src_h > bound_h {
            let scale_w = bound_w as f32 / src_w as f32;
            let scale_h = bound_h as f32 / src_h as f32;
            let scale = scale_w.min(scale_h);
            let dst_w = ((src_w as f32 * scale).round() as u32).max(2) & !1;
            let dst_h = ((src_h as f32 * scale).round() as u32).max(2) & !1;
            return (dst_w, dst_h);
        }
    }
    (src_w, src_h)
}

pub(crate) fn downscale_rgba_into<'a>(
    src_w: u32,
    src_h: u32,
    raw: &'a [u8],
    max_w: u32,
    max_h: u32,
    resizer: &mut Resizer,
    scratch: &'a mut Vec<u8>,
) -> Option<(u32, u32, &'a [u8])> {
    if src_w < 2 || src_h < 2 {
        return None;
    }
    let expected_len = (src_w as usize) * (src_h as usize) * 4;
    if raw.len() < expected_len {
        return None;
    }

    let (dst_w, dst_h) = compute_target_dims(src_w, src_h, max_w, max_h);
    if dst_w != src_w || dst_h != src_h {
        let dst_len = (dst_w as usize) * (dst_h as usize) * 4;
        scratch.resize(dst_len, 0);

        if let (Ok(src_img), Ok(mut dst_img)) = (
            ImageRef::new(src_w, src_h, &raw[..expected_len], PixelType::U8x4),
            Image::from_slice_u8(dst_w, dst_h, scratch.as_mut_slice(), PixelType::U8x4),
        ) {
            let opts = ResizeOptions::new()
                .resize_alg(ResizeAlg::Convolution(FirFilterType::Bilinear));
            if resizer.resize(&src_img, &mut dst_img, Some(&opts)).is_ok() {
                return Some((dst_w, dst_h, scratch.as_slice()));
            }
        }
        return None;
    }

    Some((src_w, src_h, &raw[..expected_len]))
}

fn encode_nv12_band(
    w: usize,
    stride: usize,
    rgba_band: &[u8],
    y_band: &mut [u8],
    uv_band: &mut [u8],
) {
    for row_pair in 0..(uv_band.len() / w) {
        let (y0_idx, y1_idx) = (row_pair * 2, row_pair * 2 + 1);
        let r0 = &rgba_band[y0_idx * stride..y0_idx * stride + w * 4];
        let r1 = &rgba_band[y1_idx * stride..y1_idx * stride + w * 4];
        let (y_row0, y_row1) = y_band[y0_idx * w..(y1_idx + 1) * w].split_at_mut(w);
        let uv_row = &mut uv_band[row_pair * w..(row_pair + 1) * w];
        for (((c0, c1), (y0, y1)), uv_dst) in r0
            .chunks_exact(8)
            .zip(r1.chunks_exact(8))
            .zip(y_row0.chunks_exact_mut(2).zip(y_row1.chunks_exact_mut(2)))
            .zip(uv_row.chunks_exact_mut(2))
        {
            let (r00, g00, b00, r01, g01, b01) = (
                c0[0] as i32,
                c0[1] as i32,
                c0[2] as i32,
                c0[4] as i32,
                c0[5] as i32,
                c0[6] as i32,
            );
            let (r10, g10, b10, r11, g11, b11) = (
                c1[0] as i32,
                c1[1] as i32,
                c1[2] as i32,
                c1[4] as i32,
                c1[5] as i32,
                c1[6] as i32,
            );
            y0[0] = (((66 * r00 + 129 * g00 + 25 * b00 + 128) >> 8) + 16) as u8;
            y0[1] = (((66 * r01 + 129 * g01 + 25 * b01 + 128) >> 8) + 16) as u8;
            y1[0] = (((66 * r10 + 129 * g10 + 25 * b10 + 128) >> 8) + 16) as u8;
            y1[1] = (((66 * r11 + 129 * g11 + 25 * b11 + 128) >> 8) + 16) as u8;
            let (r_sum, g_sum, b_sum) =
                (r00 + r01 + r10 + r11, g00 + g01 + g10 + g11, b00 + b01 + b10 + b11);
            uv_dst[0] = (((-38 * r_sum - 74 * g_sum + 112 * b_sum + 512) >> 10) + 128) as u8;
            uv_dst[1] = (((112 * r_sum - 94 * g_sum - 18 * b_sum + 512) >> 10) + 128) as u8;
        }
    }
}

/// Converts RGBA pixels into a binary WS packet:
/// `[width: u32 LE, height: u32 LE, format: u32 LE (2 = NV12), timestamp_us: u64 LE, Y..., interleaved UV...]`.
/// Crops odd edge pixels by 1 so width and height are always even for NV12.
pub(crate) fn encode_rgba_to_nv12_packet(
    src_w: u32,
    src_h: u32,
    rgba: &[u8],
    timestamp_us: u64,
    out: &mut Vec<u8>,
) -> bool {
    let (w, h) = ((src_w & !1) as usize, (src_h & !1) as usize);
    let stride = (src_w as usize) * 4;
    if w < 2 || h < 2 || rgba.len() < (src_h as usize) * stride {
        return false;
    }
    let (y_size, uv_h) = (w * h, h / 2);
    out.resize(20 + y_size + w * uv_h, 0);
    out[0..4].copy_from_slice(&(w as u32).to_le_bytes());
    out[4..8].copy_from_slice(&(h as u32).to_le_bytes());
    out[8..12].copy_from_slice(&2u32.to_le_bytes());
    out[12..20].copy_from_slice(&timestamp_us.to_le_bytes());

    let (y_plane, uv_plane) = out[20..].split_at_mut(y_size);
    let rgba_rows = &rgba[..h * stride];
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1)
        .clamp(1, 6);
    if workers <= 1 || w * h < 65_536 || uv_h < workers {
        encode_nv12_band(w, stride, rgba_rows, y_plane, uv_plane);
    } else {
        let pairs_per_band = uv_h.div_ceil(workers).max(1);
        std::thread::scope(|s| {
            let (mut rgba_r, mut y_r, mut uv_r) = (rgba_rows, y_plane, uv_plane);
            while !uv_r.is_empty() {
                let take = (uv_r.len() / w).min(pairs_per_band);
                let (rgba_b, rgba_n) = rgba_r.split_at(take * 2 * stride);
                let (y_b, y_n) = y_r.split_at_mut(take * 2 * w);
                let (uv_b, uv_n) = uv_r.split_at_mut(take * w);
                (rgba_r, y_r, uv_r) = (rgba_n, y_n, uv_n);
                if uv_r.is_empty() {
                    encode_nv12_band(w, stride, rgba_b, y_b, uv_b);
                } else {
                    s.spawn(move || encode_nv12_band(w, stride, rgba_b, y_b, uv_b));
                }
            }
        });
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_band_nv12_encodes_header_y_and_interleaved_uv() {
        let rgba: Vec<u8> = [
            [255u8, 0, 0, 255],
            [0, 255, 0, 255],
            [0, 0, 255, 255],
            [255, 255, 255, 255],
        ]
        .into_iter()
        .chain([[10, 20, 30, 255]; 4])
        .flatten()
        .collect();
        let mut pkt = Vec::new();
        assert!(encode_rgba_to_nv12_packet(4, 2, &rgba, 99, &mut pkt));
        assert_eq!(pkt.len(), 20 + (4 * 2 * 3) / 2);
        assert_eq!(&pkt[0..12], &[4, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0]);
        assert_eq!(u64::from_le_bytes(pkt[12..20].try_into().unwrap()), 99);
        assert_eq!(&pkt[20..28], &[82, 144, 41, 235, 32, 32, 32, 32]);
        let uv = |r: i32, g: i32, b: i32| {
            [
                (((-38 * r - 74 * g + 112 * b + 512) >> 10) + 128) as u8,
                (((112 * r - 94 * g - 18 * b + 512) >> 10) + 128) as u8,
            ]
        };
        assert_eq!(&pkt[28..30], &uv(275, 295, 60));
        assert_eq!(&pkt[30..32], &uv(275, 295, 570));
    }

    #[test]
    fn parallel_nv12_matches_single_band_reference() {
        let (src_w, src_h) = (513u32, 361u32);
        let rgba: Vec<u8> = (0..(src_w * src_h) as usize)
            .flat_map(|i| [(i * 3) as u8, (i * 5) as u8, (i * 7) as u8, 255])
            .collect();
        let mut parallel_pkt = Vec::new();
        assert!(encode_rgba_to_nv12_packet(
            src_w,
            src_h,
            &rgba,
            42,
            &mut parallel_pkt
        ));
        let (w, h) = ((src_w & !1) as usize, (src_h & !1) as usize);
        assert_eq!(parallel_pkt.len(), 20 + (w * h * 3) / 2);
        assert_eq!(
            u32::from_le_bytes(parallel_pkt[8..12].try_into().unwrap()),
            2
        );
        let mut ref_pkt = vec![0u8; parallel_pkt.len()];
        ref_pkt[..20].copy_from_slice(&parallel_pkt[..20]);
        let (y, uv) = ref_pkt[20..].split_at_mut(w * h);
        encode_nv12_band(
            w,
            src_w as usize * 4,
            &rgba[..h * src_w as usize * 4],
            y,
            uv,
        );
        assert_eq!(parallel_pkt, ref_pkt);
    }
}
