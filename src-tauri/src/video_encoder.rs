//! Platform-independent video encoder contract and H.264 Annex B wire packet framing.

/// Wire format identifier for Annex B H.264 packets (matches `WIRE_FMT_NV12 = 2`).
pub const WIRE_FMT_H264: u32 = 3;

/// Wire header flag bit indicating an IDR/keyframe packet.
pub const H264_FLAG_KEYFRAME: u32 = 1;

/// Fixed little-endian header size: `[width:u32, height:u32, fmt:u32, ts_us:u64, flags:u32]`.
pub const H264_WIRE_HEADER_BYTES: usize = 24;

/// Encoder session configuration shared across platform backends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VideoEncoderConfig {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate_bps: u32,
}

/// Encoded H.264 Annex B access unit emitted by a backend.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodedVideoPacket {
    pub width: u32,
    pub height: u32,
    pub timestamp_us: u64,
    pub is_keyframe: bool,
    pub data: Vec<u8>,
}

/// Runtime capabilities and active backend telemetry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VideoEncoderStats {
    pub hardware_accelerated: bool,
    pub backend_name: String,
}

/// Decoded 24-byte H.264 wire header.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct H264WireHeader {
    pub width: u32,
    pub height: u32,
    pub fmt: u32,
    pub timestamp_us: u64,
    pub flags: u32,
}

impl H264WireHeader {
    pub fn is_keyframe(&self) -> bool {
        (self.flags & H264_FLAG_KEYFRAME) != 0
    }
}

/// Platform-independent interface for hardware/software video encoder backends.
pub trait VideoEncoderBackend {
    fn request_keyframe(&mut self);
    fn update_bitrate(&mut self, bitrate_bps: u32) -> Result<(), String>;
    fn stats(&self) -> VideoEncoderStats;
}

/// Packs an `EncodedVideoPacket` into `[width:u32, height:u32, fmt:3u32, ts_us:u64, flags:u32]` + payload.
pub fn encode_h264_wire_packet(pkt: &EncodedVideoPacket, out: &mut Vec<u8>) {
    out.clear();
    out.reserve(H264_WIRE_HEADER_BYTES + pkt.data.len());
    let flags = if pkt.is_keyframe { H264_FLAG_KEYFRAME } else { 0 };
    out.extend_from_slice(&pkt.width.to_le_bytes());
    out.extend_from_slice(&pkt.height.to_le_bytes());
    out.extend_from_slice(&WIRE_FMT_H264.to_le_bytes());
    out.extend_from_slice(&pkt.timestamp_us.to_le_bytes());
    out.extend_from_slice(&flags.to_le_bytes());
    out.extend_from_slice(&pkt.data);
}

/// Validates and parses the 24-byte little-endian H.264 wire header.
pub fn decode_h264_wire_header(bytes: &[u8]) -> Result<H264WireHeader, String> {
    if bytes.len() < H264_WIRE_HEADER_BYTES {
        return Err(format!(
            "H.264 wire header too short: {} bytes (expected at least {H264_WIRE_HEADER_BYTES})",
            bytes.len()
        ));
    }

    let width = u32::from_le_bytes(bytes[0..4].try_into().unwrap());
    let height = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
    let fmt = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
    let timestamp_us = u64::from_le_bytes(bytes[12..20].try_into().unwrap());
    let flags = u32::from_le_bytes(bytes[20..24].try_into().unwrap());

    if fmt != WIRE_FMT_H264 {
        return Err(format!(
            "Unexpected wire format id: {fmt} (expected {WIRE_FMT_H264})"
        ));
    }
    if width == 0 || height == 0 {
        return Err(format!("Invalid H.264 frame dimensions: {width}x{height}"));
    }

    Ok(H264WireHeader {
        width,
        height,
        fmt,
        timestamp_us,
        flags,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct MockEncoder {
        keyframe_requests: u32,
        bitrate_bps: u32,
    }

    impl VideoEncoderBackend for MockEncoder {
        fn request_keyframe(&mut self) {
            self.keyframe_requests += 1;
        }

        fn update_bitrate(&mut self, bitrate_bps: u32) -> Result<(), String> {
            if bitrate_bps == 0 {
                return Err("bitrate must be positive".to_string());
            }
            self.bitrate_bps = bitrate_bps;
            Ok(())
        }

        fn stats(&self) -> VideoEncoderStats {
            VideoEncoderStats {
                hardware_accelerated: true,
                backend_name: "mock-hw".to_string(),
            }
        }
    }

    #[test]
    fn wire_roundtrip_preserves_keyframe_and_payload() {
        let pkt = EncodedVideoPacket {
            width: 1920,
            height: 1080,
            timestamp_us: 1_234_567,
            is_keyframe: true,
            data: vec![0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1E],
        };
        let mut wire = vec![0xAA; 10];
        encode_h264_wire_packet(&pkt, &mut wire);

        assert_eq!(wire.len(), H264_WIRE_HEADER_BYTES + pkt.data.len());
        let hdr = decode_h264_wire_header(&wire).expect("valid keyframe header");
        assert_eq!(hdr.width, 1920);
        assert_eq!(hdr.height, 1080);
        assert_eq!(hdr.fmt, WIRE_FMT_H264);
        assert_eq!(hdr.timestamp_us, 1_234_567);
        assert_eq!(hdr.flags, H264_FLAG_KEYFRAME);
        assert!(hdr.is_keyframe());
        assert_eq!(&wire[H264_WIRE_HEADER_BYTES..], pkt.data.as_slice());
    }

    #[test]
    fn wire_roundtrip_preserves_delta_frame_and_clears_flags() {
        let pkt = EncodedVideoPacket {
            width: 1280,
            height: 720,
            timestamp_us: 99,
            is_keyframe: false,
            data: vec![0x00, 0x00, 0x01, 0x41, 0x9A],
        };
        let mut wire = Vec::new();
        encode_h264_wire_packet(&pkt, &mut wire);

        let hdr = decode_h264_wire_header(&wire).expect("valid delta header");
        assert_eq!(hdr.width, 1280);
        assert_eq!(hdr.height, 720);
        assert_eq!(hdr.fmt, WIRE_FMT_H264);
        assert_eq!(hdr.timestamp_us, 99);
        assert_eq!(hdr.flags, 0);
        assert!(!hdr.is_keyframe());
        assert_eq!(&wire[H264_WIRE_HEADER_BYTES..], pkt.data.as_slice());
    }

    #[test]
    fn wire_timestamp_preserves_full_64bit_range() {
        let ts = 0xDEAD_BEEF_CAFE_BABEu64;
        let pkt = EncodedVideoPacket {
            width: 2560,
            height: 1440,
            timestamp_us: ts,
            is_keyframe: false,
            data: vec![0x01],
        };
        let mut wire = Vec::new();
        encode_h264_wire_packet(&pkt, &mut wire);

        assert_eq!(
            u64::from_le_bytes(wire[12..20].try_into().unwrap()),
            ts
        );
        let hdr = decode_h264_wire_header(&wire).expect("valid u64 ts header");
        assert_eq!(hdr.timestamp_us, ts);
    }

    #[test]
    fn rejects_short_headers() {
        for len in [0usize, 1, 12, 20, 23] {
            let buf = vec![0u8; len];
            let err = decode_h264_wire_header(&buf).unwrap_err();
            assert!(
                err.to_lowercase().contains("short") || err.contains("24"),
                "len={len} unexpected err: {err}"
            );
        }
    }

    #[test]
    fn rejects_wrong_wire_format_id() {
        let pkt = EncodedVideoPacket {
            width: 640,
            height: 360,
            timestamp_us: 500,
            is_keyframe: true,
            data: vec![0x00, 0x00, 0x01, 0x65],
        };
        let mut wire = Vec::new();
        encode_h264_wire_packet(&pkt, &mut wire);

        // Overwrite fmt (bytes 8..12) with NV12 fmt=2 and unknown fmt=99
        for bad_fmt in [0u32, 1u32, 2u32, 99u32] {
            wire[8..12].copy_from_slice(&bad_fmt.to_le_bytes());
            let err = decode_h264_wire_header(&wire).unwrap_err();
            assert!(
                err.contains("format") || err.contains("fmt"),
                "bad_fmt={bad_fmt} unexpected err: {err}"
            );
        }
    }

    #[test]
    fn rejects_zero_dimensions_in_header() {
        let mut header = [0u8; H264_WIRE_HEADER_BYTES];
        header[8..12].copy_from_slice(&WIRE_FMT_H264.to_le_bytes());
        assert!(decode_h264_wire_header(&header).unwrap_err().contains("dimensions"));

        header[0..4].copy_from_slice(&1920u32.to_le_bytes());
        assert!(decode_h264_wire_header(&header).unwrap_err().contains("dimensions"));

        header[0..4].copy_from_slice(&0u32.to_le_bytes());
        header[4..8].copy_from_slice(&1080u32.to_le_bytes());
        assert!(decode_h264_wire_header(&header).unwrap_err().contains("dimensions"));
    }

    #[test]
    fn encoder_config_and_backend_trait_contract() {
        let cfg = VideoEncoderConfig {
            width: 1920,
            height: 1080,
            fps: 60,
            bitrate_bps: 6_000_000,
        };
        assert_eq!(cfg.fps, 60);

        let mut enc = MockEncoder {
            keyframe_requests: 0,
            bitrate_bps: cfg.bitrate_bps,
        };
        enc.request_keyframe();
        assert_eq!(enc.keyframe_requests, 1);
        assert!(enc.update_bitrate(0).is_err());
        enc.update_bitrate(8_000_000).unwrap();
        assert_eq!(enc.bitrate_bps, 8_000_000);
        let stats = enc.stats();
        assert!(stats.hardware_accelerated);
        assert_eq!(stats.backend_name, "mock-hw");
    }
}
