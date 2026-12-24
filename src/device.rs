use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use data_url::DataUrl;
use image::{DynamicImage, GenericImageView, RgbImage, load_from_memory_with_format};
use mirajazz::{
    device::Device,
    error::MirajazzError,
    images::convert_image_with_format,
    state::DeviceStateUpdate,
    types::{ImageFormat, ImageMirroring, ImageMode, ImageRotation},
};
use openaction::{device_plugin, global_events::SetImageEvent};
use tokio::net::UdpSocket;
use tokio::time::{interval, timeout};
use tokio_util::sync::CancellationToken;

use crate::{
    DEVICES, config, inputs, led_config,
    managed_device::ManagedDevice,
    mappings::{
        COL_COUNT, CandidateDevice, DEVICE_TYPE, ENCODER_COUNT, FullStrip, KEY_COUNT, Kind,
        ROW_COUNT,
    },
};

const FULL_STRIP_FORMAT: ImageFormat = ImageFormat {
    mode: ImageMode::JPEG,
    size: (800, 128),
    rotation: ImageRotation::Rot180,
    mirror: ImageMirroring::None,
};

/// Initializes a device and listens for events
pub async fn device_task(candidate: CandidateDevice, token: CancellationToken) {
    log::info!("Running device task for {:?}", candidate);

    let initialize = async {
        let device = connect(&candidate).await?;
        let cfg = config::load();
        let firmware = device.firmware_version.as_deref();
        let full_strip = candidate.kind.full_strip(firmware, cfg.bgpic);

        if let Some(full_strip) = full_strip {
            log::info!(
                "Using full-width touch strip via {full_strip:?} on {:04x}:{:04x}, firmware {}",
                device.vid,
                device.pid,
                firmware
                    .map(|version| version.trim_end_matches('\0'))
                    .unwrap_or("unknown"),
            );
        }

        let underlay = load_strip_background(config::strip_background_path(&cfg).as_deref());
        let strip = full_strip.map(|mode| StripCanvas::new(mode, underlay));
        device.set_brightness(50).await?;
        clear_display(&device, strip.as_ref()).await?;

        let live = crate::led_live::snapshot().await;
        log::info!("Applying config: {:?}", cfg);
        if live.is_none()
            && let Some(led_config::LedMode::Static { ref colors }) = cfg.leds.mode
        {
            device.set_led_brightness(cfg.leds.brightness).await?;
            device.set_led_colors(colors).await?;
        }

        if let Some(enabled) = cfg.vibration {
            if candidate.kind.supports_vibration() {
                log::info!("Setting vibration: {}", enabled);
                device.set_vibration(enabled).await?;
            } else {
                log::warn!(
                    "Ignoring vibration config: {} does not support it",
                    candidate.kind.human_name()
                );
            }
        }

        Ok((device, strip, cfg))
    };
    let device: Result<_, MirajazzError> = tokio::select! {
        biased;
        _ = token.cancelled() => return,
        result = initialize => result,
    };
    let (device, strip, cfg) = match device {
        Ok(device) => device,
        Err(err) => {
            log::error!("Device {} initialization failed: {err}", candidate.id);
            return;
        }
    };

    let device = Arc::new(ManagedDevice::new(device, token.clone(), strip));
    tokio::select! {
        biased;
        _ = token.cancelled() => {},
        _ = async {
            // Publish before registering: OpenDeck may immediately send images.
            DEVICES.write().await.insert(candidate.id.clone(), device.clone());
            if let Err(err) = crate::led_live::apply_if_live(&device).await {
                device.handle_error(&candidate.id, err);
            }
            if let Err(err) = device_plugin::register_device(
                candidate.id.clone(), candidate.kind.human_name(),
                ROW_COUNT as u8, COL_COUNT as u8, ENCODER_COUNT as u8, DEVICE_TYPE,
            ).await {
                log::error!("Device {} registration failed: {err}", candidate.id);
                return;
            }
            tokio::select! {
                _ = device_events_task(&candidate, &device, &cfg) => {},
                _ = keepalive_task(&candidate, &device) => {},
            }
        } => {},
    };

    token.cancel();
    log::info!("Shutting down device {:?}", candidate);

    if timeout(Duration::from_secs(2), device.shutdown())
        .await
        .is_err()
    {
        log::warn!("Device {} shutdown timed out", candidate.id);
    }

    log::info!("Device task finished for {:?}", candidate);
}

pub async fn connect(candidate: &CandidateDevice) -> Result<Device, MirajazzError> {
    let result = Device::connect(
        &candidate.dev,
        candidate.kind.protocol_version(),
        KEY_COUNT,
        ENCODER_COUNT,
    )
    .await;

    match result {
        Ok(device) => {
            Ok(device
                .with_supports_both_encoder_states(candidate.kind.supports_both_encoder_states()))
        }
        Err(e) => {
            log::error!("Error while connecting to device: {e}");

            Err(e)
        }
    }
}

/// Handles events from device to OpenDeck
async fn device_events_task(
    candidate: &CandidateDevice,
    device: &ManagedDevice,
    cfg: &config::Config,
) -> Result<(), MirajazzError> {
    log::info!("Connecting to {} for incoming events", candidate.id);

    let reader = device.get_reader();

    log::info!("Connected to {} for incoming events", candidate.id);

    log::info!("Reader is ready for {}", candidate.id);

    let mut tracker = inputs::StripTracker::default();

    loop {
        log::debug!("Reading updates...");

        let (updates, strip) = match inputs::read_updates(&reader, cfg.strip_as_knob_press).await {
            Ok(result) => result,
            Err(e) => {
                if !device.handle_error(&candidate.id, e) {
                    break;
                }

                continue;
            }
        };

        for update in updates {
            log::debug!("New update: {:#?}", update);

            let id = candidate.id.clone();

            match update {
                DeviceStateUpdate::ButtonDown(key) => {
                    device_plugin::key_down(id, key).await.unwrap()
                }
                DeviceStateUpdate::ButtonUp(key) => device_plugin::key_up(id, key).await.unwrap(),
                DeviceStateUpdate::EncoderDown(encoder) => {
                    device_plugin::encoder_down(id, encoder).await.unwrap();
                }
                DeviceStateUpdate::EncoderUp(encoder) => {
                    device_plugin::encoder_up(id, encoder).await.unwrap();
                }
                DeviceStateUpdate::EncoderTwist(encoder, val) => {
                    device_plugin::encoder_change(id, encoder, val as i16)
                        .await
                        .unwrap();
                }
            }
        }

        if let Some(event) = strip {
            for out in tracker.on_event(event, Instant::now()) {
                match out {
                    inputs::TrackerOut::Tap(tap) => {
                        log::debug!(
                            "Strip tap section {} hold={} at {},{}",
                            tap.index,
                            tap.hold,
                            tap.x,
                            tap.y
                        );
                        device_plugin::touchscreen_press(
                            candidate.id.clone(),
                            tap.index,
                            tap.x,
                            tap.y,
                            tap.hold,
                        )
                        .await
                        .unwrap();
                    }
                    inputs::TrackerOut::SwipeLeft => {
                        send_swipe(&candidate.id, "left", cfg.strip_swipe_port).await;
                    }
                    inputs::TrackerOut::SwipeRight => {
                        send_swipe(&candidate.id, "right", cfg.strip_swipe_port).await;
                    }
                }
            }
        }
    }

    Ok(())
}

async fn send_swipe(device: &str, direction: &str, port: u16) {
    if port == 0 {
        return;
    }
    let Ok(sock) = UdpSocket::bind("127.0.0.1:0").await else {
        log::warn!("strip swipe UDP bind failed");
        return;
    };
    let payload = inputs::swipe_datagram(device, direction);
    if let Err(err) = sock
        .send_to(payload.as_bytes(), ("127.0.0.1", port))
        .await
    {
        log::debug!("strip swipe UDP send failed: {err}");
    }
}

/// Sends periodic keepalives to the device to maintain connection
async fn keepalive_task(
    candidate: &CandidateDevice,
    device: &ManagedDevice,
) -> Result<(), MirajazzError> {
    let mut interval = interval(Duration::from_secs(10));

    loop {
        interval.tick().await;

        log::debug!("Sending keepalive to {}", candidate.id);

        let Err(e) = device
            .with_awake_device(async |device| device.keep_alive().await)
            .await
        else {
            continue;
        };
        if !device.handle_error(&candidate.id, e) {
            break;
        }
    }

    Ok(())
}

fn map_position(mut position: u8, is_encoder: bool) -> Result<u8, MirajazzError> {
    if is_encoder {
        position += 10;
    }
    let position = match position {
        0 => 10,
        1 => 11,
        2 => 12,
        3 => 13,
        4 => 14,
        5 => 5,
        6 => 6,
        7 => 7,
        8 => 8,
        9 => 9,
        10 => 0,
        11 => 1,
        12 => 2,
        13 => 3,
        _ => {
            log::error!("Invalid key position");
            return Err(MirajazzError::BadData);
        }
    };
    Ok(position)
}

/// Handles different combinations of "set image" event, including clearing the specific buttons and whole device
pub async fn handle_set_image(
    device: &Device,
    evt: SetImageEvent,
    strip: Option<&StripCanvas>,
) -> Result<(), MirajazzError> {
    let is_encoder = evt.controller.as_deref() == Some("Encoder");
    let kind = Kind::from_vid_pid(device.vid, device.pid).unwrap();
    let encoder_strip = strip.filter(|_| is_encoder);
    match (evt.position, evt.image) {
        (Some(position), Some(image)) => {
            log::debug!("Setting image for button {}", position);
            let dial = position;
            let position = map_position(position, is_encoder)?;

            // OpenDeck sends image as a data url, so parse it using a library
            let url = DataUrl::process(image.as_str()).unwrap(); // Isn't expected to fail, so unwrap it is
            let (body, _fragment) = url.decode_to_vec().unwrap(); // Same here

            // Allow only image/jpeg mime for now
            if url.mime_type().subtype != "jpeg" {
                log::error!("Incorrect mime type: {}", url.mime_type());

                return Ok(()); // Not a fatal error, enough to just log it
            }

            let image = load_from_memory_with_format(body.as_slice(), image::ImageFormat::Jpeg)?;

            if let Some(strip) = encoder_strip {
                return strip.set_dial(device, dial, Some(image)).await;
            }

            let format = if is_encoder {
                kind.touch_image_format()
            } else {
                kind.image_format()
            };
            // The panel conversion stretches into `format.size`, which distorts
            // dial images (OpenDeck renders 200x100, the N4 strip is 176x112):
            // pre-fit encoder images preserving aspect ratio, so that stretch
            // becomes a no-op.
            let image = if is_encoder {
                fit_into(image, format.size)
            } else {
                image
            };

            device.set_button_image(position, format, image).await?;
            device.flush().await?;
        }
        (Some(position), None) => {
            if let Some(strip) = encoder_strip {
                return strip.set_dial(device, position, None).await;
            }
            let position = map_position(position, is_encoder)?;
            device.clear_button_image(position).await?;
            device.flush().await?;
        }
        (None, None) => {
            clear_display(device, strip).await?;
        }
        _ => {}
    }

    Ok(())
}

/// One continuous strip canvas per connection, with a quarter for each dial.
pub struct StripCanvas {
    mode: FullStrip,
    pixels: Mutex<RgbImage>,
    background: Option<RgbImage>,
}

impl StripCanvas {
    fn new(mode: FullStrip, background: Option<RgbImage>) -> Self {
        let (width, height) = FULL_STRIP_FORMAT.size;
        let mut pixels = RgbImage::new(width as u32, height as u32);
        if let Some(bg) = &background {
            image::imageops::replace(&mut pixels, bg, 0, 0);
        }
        Self {
            mode,
            pixels: Mutex::new(pixels),
            background,
        }
    }

    fn empty_tile(&self, width: usize, height: usize, dial: usize) -> RgbImage {
        if let Some(bg) = &self.background {
            let x = (dial * width) as u32;
            image::imageops::crop_imm(bg, x, 0, width as u32, height as u32).to_image()
        } else {
            RgbImage::new(width as u32, height as u32)
        }
    }

    fn update(&self, dial: u8, image: Option<DynamicImage>) -> Result<DynamicImage, MirajazzError> {
        let dial = usize::from(dial);
        if dial >= ENCODER_COUNT {
            log::error!("Invalid dial position {dial}");
            return Err(MirajazzError::BadData);
        }

        let (strip_width, height) = FULL_STRIP_FORMAT.size;
        let width = strip_width / ENCODER_COUNT;
        let tile = match image {
            Some(image) => fit_into(image, (width, height)).into_rgb8(),
            None => self.empty_tile(width, height, dial),
        };
        let mut pixels = self.pixels.lock().unwrap();
        image::imageops::replace(&mut *pixels, &tile, (dial * width) as i64, 0);
        Ok(DynamicImage::ImageRgb8(pixels.clone()))
    }

    async fn set_dial(
        &self,
        device: &Device,
        dial: u8,
        image: Option<DynamicImage>,
    ) -> Result<(), MirajazzError> {
        let image = self.update(dial, image)?;
        match self.mode {
            FullStrip::ImageSlot(index) => {
                device
                    .set_button_image(index, FULL_STRIP_FORMAT, image)
                    .await?;
                device.flush().await
            }
            FullStrip::Bgpic => send_strip_bgpic(device, image).await,
        }
    }
}

fn load_strip_background(path: Option<&Path>) -> Option<RgbImage> {
    let path = path?;
    match image::open(path) {
        Ok(image) => {
            log::info!("Loaded strip background from {}", path.display());
            Some(fit_into(image, FULL_STRIP_FORMAT.size).into_rgb8())
        }
        Err(err) => {
            log::warn!("Failed to load strip background {}: {err}", path.display());
            None
        }
    }
}

async fn clear_display(device: &Device, strip: Option<&StripCanvas>) -> Result<(), MirajazzError> {
    let background = strip.and_then(|strip| {
        let mut pixels = strip.pixels.lock().unwrap();
        pixels.fill(0);
        if let Some(bg) = &strip.background {
            image::imageops::replace(&mut *pixels, bg, 0, 0);
        }
        (strip.mode == FullStrip::Bgpic).then(|| DynamicImage::ImageRgb8(pixels.clone()))
    });
    device.clear_all_button_images().await?;
    if let Some(background) = background {
        return send_strip_bgpic(device, background).await;
    }
    device.flush().await
}

async fn send_strip_bgpic(device: &Device, image: DynamicImage) -> Result<(), MirajazzError> {
    let jpeg = convert_image_with_format(FULL_STRIP_FORMAT, image).await?;
    let len = u32::try_from(jpeg.len()).map_err(|_| MirajazzError::BadData)?;
    let (width, height) = FULL_STRIP_FORMAT.size;
    let mut report = b"\0CRT\0\0BGPIC".to_vec();
    report.extend_from_slice(&len.to_be_bytes());
    // BGPIC encodes x, y, width and height as big-endian u16s, then 0 and the layer.
    for value in [0, 0, width as u16, height as u16] {
        report.extend_from_slice(&value.to_be_bytes());
    }
    report.extend_from_slice(&[0, 0]);
    device.write_extended_data(&mut report).await?;

    // All supported devices use 1024-byte HID payloads after the report ID.
    for chunk in jpeg.chunks(1024) {
        report[1..1 + chunk.len()].copy_from_slice(chunk);
        report[1 + chunk.len()..].fill(0);
        device.write_data(&report).await?;
    }

    device
        .write_extended_data(&mut b"\0CRT\0\0STP".to_vec())
        .await
}

/// Fit `image` inside `size` preserving aspect ratio, with black padding.
/// `set_button_image` stretches into the panel format, which distorts images
/// whose aspect differs (e.g. OpenDeck's 200x100 dial image on the 176x112
/// touch strip); pre-fitting here keeps shapes intact at the cost of small
/// letterbox bars.
fn fit_into(image: DynamicImage, size: (usize, usize)) -> DynamicImage {
    let (ws, hs) = (size.0 as u32, size.1 as u32);
    let (w, h) = image.dimensions();
    if w == ws && h == hs {
        return image;
    }
    let scale = (ws as f32 / w as f32).min(hs as f32 / h as f32);
    let nw = ((w as f32 * scale).round() as u32).clamp(1, ws);
    let nh = ((h as f32 * scale).round() as u32).clamp(1, hs);
    let fitted = image
        .resize_exact(nw, nh, image::imageops::FilterType::Nearest)
        .into_rgb8();
    let mut canvas = RgbImage::new(ws, hs);
    image::imageops::replace(
        &mut canvas,
        &fitted,
        i64::from((ws - nw) / 2),
        i64::from((hs - nh) / 2),
    );
    DynamicImage::ImageRgb8(canvas)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    #[test]
    fn full_strip_preserves_the_whole_dial_image() {
        let background = Rgb([0, 0, 255]);
        let edge = Rgb([255, 0, 0]);
        let image = RgbImage::from_fn(200, 100, |x, y| {
            if x == 0 || x == 199 || y == 0 || y == 99 {
                edge
            } else {
                background
            }
        });
        let strip = StripCanvas::new(FullStrip::ImageSlot(3), None);
        let frame = strip
            .update(1, Some(DynamicImage::ImageRgb8(image.clone())))
            .unwrap()
            .into_rgb8();

        let rendered = frame.view(200, 14, 200, 100).to_image();
        assert_eq!(rendered, image);
        for (x, y) in [(200, 13), (399, 114), (199, 64), (400, 64)] {
            assert_eq!(frame.get_pixel(x, y), &Rgb([0, 0, 0]));
        }
    }

    #[test]
    fn strip_background_shows_under_empty_tiles() {
        let underlay = RgbImage::from_fn(800, 128, |x, _| {
            if x < 200 {
                Rgb([10, 20, 30])
            } else {
                Rgb([40, 50, 60])
            }
        });
        let strip = StripCanvas::new(FullStrip::Bgpic, Some(underlay));
        let frame = strip.update(0, None).unwrap().into_rgb8();
        assert_eq!(frame.get_pixel(10, 10), &Rgb([10, 20, 30]));
        assert_eq!(frame.get_pixel(210, 10), &Rgb([40, 50, 60]));
    }
}
