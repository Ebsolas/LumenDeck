use serde::Deserialize;
use std::fs;
use std::path::PathBuf;

use crate::led_config::LedConfig;

/// Default UDP port on 127.0.0.1 for swipe datagrams. `0` disables.
pub const DEFAULT_STRIP_SWIPE_PORT: u16 = 19844;
/// Default UDP port on 127.0.0.1 for live LED JSON. `0` disables.
pub const DEFAULT_LED_UDP_PORT: u16 = 19845;

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct Config {
    /// `None` — no vibration command sent; `Some(true|false)` — enable/disable
    /// on connect. Only applied on devices whose firmware supports it.
    pub vibration: Option<bool>,
    /// Override automatic BGPIC selection for connected devices.
    pub bgpic: Option<bool>,
    pub leds: LedConfig,
    /// When true, strip section taps `0x40`–`0x43` are reported as knob presses
    /// (v0.12.0 behaviour). Default false: send OpenDeck `touchscreenPress`.
    pub strip_as_knob_press: bool,
    /// UDP port on 127.0.0.1 for swipe JSON. `0` disables the side channel.
    pub strip_swipe_port: u16,
    /// Optional full-width strip underlay (jpeg/png/bmp), composited under the
    /// four encoder tiles before BGPIC. Relative paths are from the config dir.
    pub strip_background: Option<String>,
    /// UDP port on 127.0.0.1 for live LED JSON from LumenDeck. `0` disables.
    pub led_udp_port: u16,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            vibration: None,
            bgpic: None,
            leds: LedConfig::default(),
            strip_as_knob_press: false,
            strip_swipe_port: DEFAULT_STRIP_SWIPE_PORT,
            strip_background: None,
            led_udp_port: DEFAULT_LED_UDP_PORT,
        }
    }
}

/// Loads `config.toml`, then applies `leds.toml` on top of it (if present) as
/// an override for just the `[leds]` section.
pub fn load() -> Config {
    let mut config = config_path("config.toml")
        .and_then(read_toml::<Config>)
        .unwrap_or_default();

    if let Some(leds) = config_path("leds.toml").and_then(read_toml::<LedConfig>) {
        config.leds = leds;
    }

    config.leds = config.leds.resolved_colors();
    config
}

pub fn leds_toml_path() -> Option<PathBuf> {
    config_path("leds.toml")
}

pub fn strip_background_path(cfg: &Config) -> Option<PathBuf> {
    let raw = cfg.strip_background.as_deref()?.trim();
    if raw.is_empty() {
        return None;
    }
    let path = PathBuf::from(raw);
    if path.is_absolute() {
        return Some(path);
    }
    Some(config_dir()?.join(path))
}

fn read_toml<T: for<'de> Deserialize<'de>>(path: PathBuf) -> Option<T> {
    let contents = fs::read_to_string(&path).ok()?;
    match toml::from_str::<T>(&contents) {
        Ok(v) => Some(v),
        Err(e) => {
            log::warn!("Failed to parse {}: {e}", path.display());
            None
        }
    }
}

fn config_dir() -> Option<PathBuf> {
    Some(dirs::config_dir()?.join("opendeck-akp05"))
}

fn config_path(name: &str) -> Option<PathBuf> {
    Some(config_dir()?.join(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_config_keeps_working_defaults() {
        let cfg: Config = toml::from_str(
            r#"
bgpic = true
vibration = false

[leds]
brightness = 60
"#,
        )
        .unwrap();
        assert_eq!(cfg.bgpic, Some(true));
        assert_eq!(cfg.vibration, Some(false));
        assert!(!cfg.strip_as_knob_press);
        assert_eq!(cfg.strip_swipe_port, DEFAULT_STRIP_SWIPE_PORT);
        assert_eq!(cfg.strip_background, None);
        assert_eq!(cfg.led_udp_port, DEFAULT_LED_UDP_PORT);
        assert_eq!(cfg.leds.brightness, 60);
    }

    #[test]
    fn new_keys_parse() {
        let cfg: Config = toml::from_str(
            r#"
strip_as_knob_press = true
strip_swipe_port = 0
strip_background = "underlay.jpg"
led_udp_port = 0
"#,
        )
        .unwrap();
        assert!(cfg.strip_as_knob_press);
        assert_eq!(cfg.strip_swipe_port, 0);
        assert_eq!(cfg.strip_background.as_deref(), Some("underlay.jpg"));
        assert_eq!(cfg.led_udp_port, 0);
    }
}
