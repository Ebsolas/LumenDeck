use std::path::PathBuf;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use serde_json::Value;
use tokio::net::UdpSocket;
use tokio::sync::Mutex;
use tokio::time::interval;
use tokio_util::sync::CancellationToken;

use crate::led_config::{LedMode, Rgb};
use crate::{DEVICES, config, managed_device::ManagedDevice};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveLeds {
    pub brightness: u8,
    pub colors: [Rgb; 4],
}

static LIVE: LazyLock<Mutex<Option<LiveLeds>>> = LazyLock::new(|| Mutex::new(None));

pub async fn snapshot() -> Option<LiveLeds> {
    LIVE.lock().await.clone()
}

pub fn clamp_u8(value: i64) -> u8 {
    value.clamp(0, 255) as u8
}

pub fn clamp_brightness(value: i64) -> u8 {
    value.clamp(0, 100) as u8
}

fn rgb_from_value(value: &Value) -> Option<Rgb> {
    match value {
        Value::String(s) => parse_hex(s),
        Value::Array(items) if items.len() >= 3 => Some([
            clamp_u8(items[0].as_i64().unwrap_or(0)),
            clamp_u8(items[1].as_i64().unwrap_or(0)),
            clamp_u8(items[2].as_i64().unwrap_or(0)),
        ]),
        _ => None,
    }
}

fn parse_hex(s: &str) -> Option<Rgb> {
    let t = s.trim().trim_start_matches('#');
    let hex = match t.len() {
        3 => format!(
            "{a}{a}{b}{b}{c}{c}",
            a = &t[0..1],
            b = &t[1..2],
            c = &t[2..3]
        ),
        6 => t.to_string(),
        8 => t[..6].to_string(),
        _ => return None,
    };
    let n = u32::from_str_radix(&hex, 16).ok()?;
    Some([
        ((n >> 16) & 0xff) as u8,
        ((n >> 8) & 0xff) as u8,
        (n & 0xff) as u8,
    ])
}

/// Parses a LumenDeck LED datagram. Invalid payloads return `None`.
pub fn parse_led_datagram(bytes: &[u8]) -> Option<LiveLeds> {
    let text = std::str::from_utf8(bytes).ok()?;
    let v: Value = serde_json::from_str(text).ok()?;
    if v.get("v")?.as_u64()? != 1 {
        return None;
    }
    if v.get("type")?.as_str()? != "leds" {
        return None;
    }
    if let Some(src) = v.get("src")
        && src.as_str()? != "lumendeck"
    {
        return None;
    }
    if v.get("off").and_then(Value::as_bool) == Some(true) {
        return Some(LiveLeds {
            brightness: 0,
            colors: [[0, 0, 0]; 4],
        });
    }
    let brightness = v
        .get("brightness")
        .and_then(Value::as_i64)
        .map(clamp_brightness)
        .unwrap_or(100);
    let raw = v.get("colors").and_then(Value::as_array);
    let mut colors = [[255_u8, 255, 255]; 4];
    if let Some(items) = raw {
        let mut last = [255_u8, 255, 255];
        for i in 0..4 {
            if let Some(parsed) = items.get(i).and_then(rgb_from_value) {
                last = parsed;
            }
            colors[i] = last;
        }
    }
    Some(LiveLeds {
        brightness,
        colors,
    })
}

pub async fn set_live(state: LiveLeds) {
    *LIVE.lock().await = Some(state.clone());
    apply_to_devices(&state).await;
}

async fn apply_to_devices(state: &LiveLeds) {
    let devices: Vec<(String, Arc<ManagedDevice>)> = DEVICES
        .read()
        .await
        .iter()
        .map(|(id, device)| (id.clone(), device.clone()))
        .collect();
    for (id, device) in devices {
        if let Err(err) = device.set_leds(state.brightness, &state.colors).await {
            device.handle_error(&id, err);
        }
    }
}

pub async fn apply_if_live(device: &ManagedDevice) -> Result<(), mirajazz::error::MirajazzError> {
    if let Some(state) = snapshot().await {
        device.set_leds(state.brightness, &state.colors).await?;
    }
    Ok(())
}

pub async fn run(cancel: CancellationToken) {
    let cfg = config::load();
    let mut file_mtime = current_mtime(config::leds_toml_path());
    let sock = if cfg.led_udp_port == 0 {
        None
    } else {
        match UdpSocket::bind(("127.0.0.1", cfg.led_udp_port)).await {
            Ok(s) => {
                log::info!(
                    "LED UDP listening on 127.0.0.1:{}",
                    cfg.led_udp_port
                );
                Some(s)
            }
            Err(err) => {
                log::warn!("LED UDP bind failed: {err}");
                None
            }
        }
    };

    let mut poll = interval(Duration::from_secs(1));
    let mut buf = [0u8; 2048];
    loop {
        let file_tick = async {
            poll.tick().await;
            let path = config::leds_toml_path();
            let mtime = current_mtime(path);
            if mtime != file_mtime {
                file_mtime = mtime;
                if let Some(leds) = load_file_leds() {
                    log::info!("Applying leds.toml change");
                    set_live(leds).await;
                }
            }
        };
        if let Some(s) = &sock {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                _ = file_tick => {}
                result = s.recv_from(&mut buf) => {
                    if let Ok((n, addr)) = result {
                        if !addr.ip().is_loopback() {
                            continue;
                        }
                        if let Some(state) = parse_led_datagram(&buf[..n]) {
                            set_live(state).await;
                        }
                    }
                }
            }
        } else {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                _ = file_tick => {}
            }
        }
    }
}

fn current_mtime(path: Option<PathBuf>) -> Option<std::time::SystemTime> {
    path.and_then(|p| std::fs::metadata(p).ok()?.modified().ok())
}

fn load_file_leds() -> Option<LiveLeds> {
    let cfg = config::load();
    match cfg.leds.mode {
        Some(LedMode::Static { colors }) if colors.len() >= 4 => Some(LiveLeds {
            brightness: cfg.leds.brightness.min(100),
            colors: [colors[0], colors[1], colors[2], colors[3]],
        }),
        Some(LedMode::Static { colors }) if !colors.is_empty() => {
            let last = *colors.last().unwrap();
            let mut out = [last; 4];
            for (i, c) in colors.iter().take(4).enumerate() {
                out[i] = *c;
            }
            Some(LiveLeds {
                brightness: cfg.leds.brightness.min(100),
                colors: out,
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_clamps_and_repeats() {
        let msg = br#"{"v":1,"src":"lumendeck","type":"leds","brightness":160,"colors":[[300,-1,10],[0,255,0]]}"#;
        let parsed = parse_led_datagram(msg).unwrap();
        assert_eq!(parsed.brightness, 100);
        assert_eq!(parsed.colors[0], [255, 0, 10]);
        assert_eq!(parsed.colors[1], [0, 255, 0]);
        assert_eq!(parsed.colors[2], [0, 255, 0]);
        assert_eq!(parsed.colors[3], [0, 255, 0]);
    }

    #[test]
    fn parse_off_and_hex() {
        let off = parse_led_datagram(br#"{"v":1,"src":"lumendeck","type":"leds","off":true}"#)
            .unwrap();
        assert_eq!(off.brightness, 0);
        assert_eq!(off.colors[0], [0, 0, 0]);
        let hex = parse_led_datagram(
            r##"{"v":1,"type":"leds","brightness":10,"colors":["#ff0000","#0f0","#0000ff","#ffff00"]}"##
                .as_bytes(),
        )
        .unwrap();
        assert_eq!(hex.colors[0], [255, 0, 0]);
        assert_eq!(hex.colors[1], [0, 255, 0]);
        assert_eq!(hex.brightness, 10);
    }

    #[test]
    fn parse_rejects_bad_payloads() {
        assert!(parse_led_datagram(br#"{"v":2,"type":"leds"}"#).is_none());
        assert!(parse_led_datagram(br#"not json"#).is_none());
        assert!(parse_led_datagram(br#"{"v":1,"src":"evil","type":"leds"}"#).is_none());
        assert!(parse_led_datagram(br#"{"v":1,"type":"swipe"}"#).is_none());
    }
}
