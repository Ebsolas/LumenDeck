use std::time::{Duration, Instant};

use mirajazz::{
    error::MirajazzError,
    state::{DeviceStateReader, DeviceStateUpdate},
    types::DeviceInput,
};

use crate::mappings::{ENCODER_COUNT, KEY_COUNT};

/// OpenDeck encoder cells are 200×100; use the cell centre when the report
/// has no coordinates.
pub const DEFAULT_TAP_X: u16 = 100;
pub const DEFAULT_TAP_Y: u16 = 50;
pub const LONG_PRESS: Duration = Duration::from_millis(500);

const SECTION_X_RANGES: [std::ops::RangeInclusive<u16>; 4] =
    [5..=181, 204..=380, 403..=579, 602..=778];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StripEvent {
    Section {
        index: u8,
        pressed: bool,
        x: u16,
        y: u16,
    },
    SwipeLeft,
    SwipeRight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EmittedTap {
    pub index: u8,
    pub hold: bool,
    pub x: u16,
    pub y: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrackerOut {
    Tap(EmittedTap),
    SwipeLeft,
    SwipeRight,
}

/// Converts raw section down/up into Stream Deck–style `touchTap` events.
///
/// Firmware that only sends presses (SDK: “only press events are available
/// for the secondary screen”) never produces `hold=true`. After a real
/// release (`state == 0`) is observed, later taps wait for that release and
/// set `hold` from press duration. No timeout is used to invent a hold.
#[derive(Debug, Default)]
pub struct StripTracker {
    down_at: [Option<Instant>; ENCODER_COUNT],
    last_pos: [(u16, u16); ENCODER_COUNT],
    saw_release: bool,
}

impl StripTracker {
    pub fn on_event(&mut self, event: StripEvent, now: Instant) -> Vec<TrackerOut> {
        match event {
            StripEvent::SwipeLeft => {
                self.forget_downs();
                vec![TrackerOut::SwipeLeft]
            }
            StripEvent::SwipeRight => {
                self.forget_downs();
                vec![TrackerOut::SwipeRight]
            }
            StripEvent::Section {
                index,
                pressed,
                x,
                y,
            } => self.on_section(index, pressed, x, y, now),
        }
    }

    fn on_section(
        &mut self,
        index: u8,
        pressed: bool,
        x: u16,
        y: u16,
        now: Instant,
    ) -> Vec<TrackerOut> {
        let i = index as usize;
        if i >= ENCODER_COUNT {
            return Vec::new();
        }
        self.last_pos[i] = (x, y);
        if !pressed {
            let was_press_only = !self.saw_release;
            self.saw_release = true;
            let Some(t0) = self.down_at[i].take() else {
                if was_press_only {
                    return Vec::new();
                }
                return vec![TrackerOut::Tap(EmittedTap {
                    index,
                    hold: false,
                    x,
                    y,
                })];
            };
            let hold = now.saturating_duration_since(t0) >= LONG_PRESS;
            if was_press_only {
                // Down already emitted hold=false. Only add a hold event if
                // this first-seen release was actually a long press.
                if hold {
                    return vec![TrackerOut::Tap(EmittedTap {
                        index,
                        hold: true,
                        x,
                        y,
                    })];
                }
                return Vec::new();
            }
            return vec![TrackerOut::Tap(EmittedTap {
                index,
                hold,
                x,
                y,
            })];
        }
        self.down_at[i] = Some(now);
        if self.saw_release {
            Vec::new()
        } else {
            vec![TrackerOut::Tap(EmittedTap {
                index,
                hold: false,
                x,
                y,
            })]
        }
    }

    fn forget_downs(&mut self) {
        self.down_at = [None; ENCODER_COUNT];
    }
}

#[derive(Debug)]
enum Decoded {
    Idle,
    Strip(StripEvent),
    Device(DeviceInput),
}

pub fn process_input(input: u8, state: u8) -> Result<DeviceInput, MirajazzError> {
    process_input_with_mode(input, state, true)
}

fn process_input_with_mode(
    input: u8,
    state: u8,
    strip_as_knob_press: bool,
) -> Result<DeviceInput, MirajazzError> {
    log::debug!("Processing input: {input}=0x{input:02x}=0b{input:08b}, {state}");

    match input {
        (1..=10) => read_button_press(input, state),
        0xa0 | 0xa1 | 0x50 | 0x51 | 0x90 | 0x91 | 0x70 | 0x71 => read_encoder_value(input),
        0x37 | 0x35 | 0x33 | 0x36 | 0x00 | 0x40 | 0x41 | 0x42 | 0x43 | 0x38 | 0x39 => {
            if !strip_as_knob_press && matches!(input, 0x00 | 0x40 | 0x41 | 0x42 | 0x43 | 0x38 | 0x39)
            {
                // Strip events are decoded from the full report instead.
                return Ok(DeviceInput::NoData);
            }
            read_encoder_press(input, state)
        }
        _ => Err(MirajazzError::BadData),
    }
}

pub async fn read_updates(
    reader: &DeviceStateReader,
    strip_as_knob_press: bool,
) -> Result<(Vec<DeviceStateUpdate>, Option<StripEvent>), MirajazzError> {
    let report = reader.raw_read_data(512).await?;
    match decode_report(&report, reader.protocol_version, strip_as_knob_press)? {
        Decoded::Idle => Ok((Vec::new(), None)),
        Decoded::Strip(event) => Ok((Vec::new(), Some(event))),
        Decoded::Device(input) => {
            let updates = device_input_to_updates(
                input,
                &mut *reader.states.lock().await,
                reader.supports_both_keypress_states,
                reader.supports_both_encoder_states,
            );
            Ok((updates, None))
        }
    }
}

fn decode_report(
    report: &[u8],
    protocol_version: usize,
    strip_as_knob_press: bool,
) -> Result<Decoded, MirajazzError> {
    // ACK ARX reports stream touch positions and don't indicate a completed tap.
    if report.starts_with(b"ACK\0ARX\0") {
        return Ok(Decoded::Idle);
    }
    if protocol_version > 0 && !report.starts_with(b"ACK") {
        return Ok(Decoded::Idle);
    }
    if report.len() < 11 {
        return Err(MirajazzError::BadData);
    }

    let input = report[9];
    let state = report[10];
    let (abs_x, abs_y) = coords_from_report(report);

    if !strip_as_knob_press {
        if let Some(event) = classify_strip(input, state, abs_x, abs_y) {
            return Ok(Decoded::Strip(event));
        }
        if input == 0x00 {
            return Ok(Decoded::Idle);
        }
    }

    match process_input_with_mode(input, state, strip_as_knob_press) {
        Ok(DeviceInput::NoData) => Ok(Decoded::Idle),
        Ok(other) => Ok(Decoded::Device(other)),
        Err(e) => Err(e),
    }
}

fn coords_from_report(report: &[u8]) -> (Option<u16>, Option<u16>) {
    if report.len() < 13 {
        return (None, None);
    }
    let x = u16::from_be_bytes([report[11], report[12]]);
    let y = if report.len() >= 15 {
        Some(u16::from_be_bytes([report[13], report[14]]))
    } else {
        None
    };
    let x = (x > 0).then_some(x);
    (x, y.filter(|&v| v > 0))
}

fn classify_strip(
    input: u8,
    state: u8,
    abs_x: Option<u16>,
    abs_y: Option<u16>,
) -> Option<StripEvent> {
    match input {
        0x38 => Some(StripEvent::SwipeLeft),
        0x39 => Some(StripEvent::SwipeRight),
        0x40..=0x43 => {
            let index = input - 0x40;
            Some(section_event(index, state != 0, abs_x, abs_y))
        }
        0x00 => {
            let x = abs_x?;
            let index = SECTION_X_RANGES
                .iter()
                .position(|range| range.contains(&x))? as u8;
            Some(section_event(index, state != 0, abs_x, abs_y))
        }
        _ => None,
    }
}

fn section_event(index: u8, pressed: bool, abs_x: Option<u16>, abs_y: Option<u16>) -> StripEvent {
    let x = abs_x
        .map(|v| v.saturating_sub(u16::from(index) * 200).min(199))
        .unwrap_or(DEFAULT_TAP_X);
    let y = abs_y.unwrap_or(DEFAULT_TAP_Y).min(99);
    StripEvent::Section {
        index,
        pressed,
        x,
        y,
    }
}

fn device_input_to_updates(
    input: DeviceInput,
    previous: &mut mirajazz::state::DeviceState,
    reports_key_releases: bool,
    reports_encoder_releases: bool,
) -> Vec<DeviceStateUpdate> {
    use DeviceStateUpdate::*;
    match input {
        DeviceInput::ButtonStateChange(buttons) => press_updates(
            &mut previous.buttons,
            buttons,
            reports_key_releases,
            ButtonDown,
            ButtonUp,
        ),
        DeviceInput::EncoderStateChange(encoders) => press_updates(
            &mut previous.encoders,
            encoders,
            reports_encoder_releases,
            EncoderDown,
            EncoderUp,
        ),
        DeviceInput::EncoderTwist(values) => values
            .into_iter()
            .enumerate()
            .filter(|&(_, ticks)| ticks != 0)
            .map(|(index, ticks)| EncoderTwist(index as u8, ticks))
            .collect(),
        DeviceInput::NoData => Vec::new(),
    }
}

fn press_updates(
    previous: &mut Vec<bool>,
    current: Vec<bool>,
    reports_releases: bool,
    down: fn(u8) -> DeviceStateUpdate,
    up: fn(u8) -> DeviceStateUpdate,
) -> Vec<DeviceStateUpdate> {
    if previous.len() < current.len() {
        previous.resize(current.len(), false);
    }
    let mut updates = Vec::new();
    for (index, (&pressed, &was_pressed)) in current.iter().zip(previous.iter()).enumerate() {
        let index = index as u8;
        if reports_releases {
            match (pressed, was_pressed) {
                (true, false) => updates.push(down(index)),
                (false, true) => updates.push(up(index)),
                _ => {}
            }
        } else if pressed {
            updates.extend([down(index), up(index)]);
        }
    }
    *previous = current;
    updates
}

fn read_button_states(states: &[u8]) -> Vec<bool> {
    let mut bools = vec![];

    for i in 0..KEY_COUNT {
        bools.push(states[i + 1] != 0);
    }

    bools
}

fn read_button_press(input: u8, state: u8) -> Result<DeviceInput, MirajazzError> {
    let mut button_states = vec![0x01];
    button_states.extend(vec![0u8; KEY_COUNT + 1]);

    if input == 0 {
        return Ok(DeviceInput::ButtonStateChange(read_button_states(
            &button_states,
        )));
    }

    let pressed_index: usize = match input {
        (1..=10) => input as usize,
        // Three buttons without displays
        0x00 => 11,
        0x41 => 12,
        0x42 => 13,
        0x43 => 14,
        0x38 => 15,
        _ => return Err(MirajazzError::BadData),
    };
    if pressed_index >= 11 {
        button_states[pressed_index] = 1;
    } else {
        button_states[pressed_index] = state;
    }

    Ok(DeviceInput::ButtonStateChange(read_button_states(
        &button_states,
    )))
}

fn read_encoder_value(input: u8) -> Result<DeviceInput, MirajazzError> {
    let mut encoder_values = vec![0i8; ENCODER_COUNT];

    let (encoder, value): (usize, i8) = match input {
        // Encoder 1 (left most)
        0xa0 => (0, -1),
        0xa1 => (0, 1),
        // Encoder 2
        0x50 => (1, -1),
        0x51 => (1, 1),
        // Encoder 3
        0x90 => (2, -1),
        0x91 => (2, 1),
        // Encoder 4 (right most)
        0x70 => (3, -1),
        0x71 => (3, 1),
        _ => return Err(MirajazzError::BadData),
    };

    encoder_values[encoder] = value;
    Ok(DeviceInput::EncoderTwist(encoder_values))
}

fn read_encoder_press(input: u8, _state: u8) -> Result<DeviceInput, MirajazzError> {
    let mut encoder_states = vec![false; ENCODER_COUNT];

    let encoder: usize = match input {
        0x37 | 0x00 | 0x40 => 0, // Left most
        0x35 | 0x41 => 1,
        0x33 | 0x42 => 2,
        0x36 | 0x43 => 3, // Right most
        // Ignore swipe for now because they are unreliabe/detected incorrectly
        // 0x38 => 4,
        // 0x39 => 5,
        _ => return Err(MirajazzError::BadData),
    };

    encoder_states[encoder] = true;
    Ok(DeviceInput::EncoderStateChange(encoder_states))
}

pub fn swipe_datagram(device: &str, direction: &str) -> String {
    serde_json::json!({
        "v": 1,
        "src": "opendeck-akp05",
        "type": "swipe",
        "device": device,
        "direction": direction,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ack_report(input: u8, state: u8, x: Option<u16>) -> Vec<u8> {
        let mut report = b"ACK\0\0OK\0\0".to_vec();
        report.extend_from_slice(&[input, state]);
        if let Some(x) = x {
            report.extend_from_slice(&x.to_be_bytes());
        } else {
            report.extend_from_slice(&[0, 0]);
        }
        report.resize(16, 0);
        report
    }

    #[test]
    fn old_mode_maps_section_to_knob() {
        let DeviceInput::EncoderStateChange(pressed) =
            process_input_with_mode(0x40, 1, true).unwrap()
        else {
            panic!("expected encoder");
        };
        assert_eq!(pressed, vec![true, false, false, false]);
        assert!(matches!(
            process_input_with_mode(0x38, 1, true),
            Err(MirajazzError::BadData)
        ));
    }

    #[test]
    fn new_mode_section_and_swipe() {
        let report = ack_report(0x42, 1, None);
        let Decoded::Strip(StripEvent::Section {
            index: 2,
            pressed: true,
            x: DEFAULT_TAP_X,
            y: DEFAULT_TAP_Y,
        }) = decode_report(&report, 3, false).unwrap()
        else {
            panic!("expected section 2 tap");
        };

        let left = ack_report(0x38, 1, None);
        assert!(matches!(
            decode_report(&left, 3, false).unwrap(),
            Decoded::Strip(StripEvent::SwipeLeft)
        ));
        let right = ack_report(0x39, 1, None);
        assert!(matches!(
            decode_report(&right, 3, false).unwrap(),
            Decoded::Strip(StripEvent::SwipeRight)
        ));
    }

    #[test]
    fn new_mode_keeps_knob_presses() {
        let report = ack_report(0x37, 1, None);
        let Decoded::Device(DeviceInput::EncoderStateChange(pressed)) =
            decode_report(&report, 3, false).unwrap()
        else {
            panic!("expected knob encoder");
        };
        assert_eq!(pressed, vec![true, false, false, false]);
    }

    #[test]
    fn arx_and_short_ack_are_idle() {
        let arx = b"ACK\0ARX\0\0\0\0\x6f\0\x41".to_vec();
        assert!(matches!(
            decode_report(&arx, 3, false).unwrap(),
            Decoded::Idle
        ));
        assert!(matches!(
            decode_report(b"NOTACK", 3, false).unwrap(),
            Decoded::Idle
        ));
    }

    #[test]
    fn coordinate_release_maps_section() {
        let report = ack_report(0, 0, Some(500));
        let Decoded::Strip(StripEvent::Section {
            index: 2,
            pressed: false,
            ..
        }) = decode_report(&report, 3, false).unwrap()
        else {
            panic!("expected section 2 release");
        };
    }

    #[test]
    fn tracker_press_only_is_tap_not_hold() {
        let mut t = StripTracker::default();
        let t0 = Instant::now();
        let out = t.on_event(
            StripEvent::Section {
                index: 1,
                pressed: true,
                x: 10,
                y: 20,
            },
            t0,
        );
        assert_eq!(
            out,
            vec![TrackerOut::Tap(EmittedTap {
                index: 1,
                hold: false,
                x: 10,
                y: 20,
            })]
        );
        let later = t0 + LONG_PRESS + Duration::from_millis(10);
        // No release: must not invent a hold.
        assert!(t.down_at[1].is_some());
        let _ = later;
    }

    #[test]
    fn tracker_release_enables_hold() {
        let mut t = StripTracker::default();
        let t0 = Instant::now();
        t.on_event(
            StripEvent::Section {
                index: 0,
                pressed: true,
                x: 1,
                y: 2,
            },
            t0,
        );
        // First release after a press-only tap: short → no extra event.
        let short = t0 + Duration::from_millis(50);
        assert!(
            t.on_event(
                StripEvent::Section {
                    index: 0,
                    pressed: false,
                    x: 1,
                    y: 2,
                },
                short,
            )
            .is_empty()
        );
        assert!(t.saw_release);

        let t1 = short + Duration::from_millis(1);
        assert!(
            t.on_event(
                StripEvent::Section {
                    index: 0,
                    pressed: true,
                    x: 3,
                    y: 4,
                },
                t1,
            )
            .is_empty()
        );
        let held = t1 + LONG_PRESS + Duration::from_millis(1);
        assert_eq!(
            t.on_event(
                StripEvent::Section {
                    index: 0,
                    pressed: false,
                    x: 3,
                    y: 4,
                },
                held,
            ),
            vec![TrackerOut::Tap(EmittedTap {
                index: 0,
                hold: true,
                x: 3,
                y: 4,
            })]
        );
    }

    #[test]
    fn swipe_json_shape() {
        let s = swipe_datagram("n4abc", "left");
        let v: serde_json::Value = serde_json::from_str(&s).unwrap();
        assert_eq!(v["v"], 1);
        assert_eq!(v["src"], "opendeck-akp05");
        assert_eq!(v["type"], "swipe");
        assert_eq!(v["device"], "n4abc");
        assert_eq!(v["direction"], "left");
    }
}
