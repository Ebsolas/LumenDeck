# LumenDeck

LumenDeck is an [OpenDeck](https://github.com/nekename/OpenDeck) plugin that lets a VSDInside N4 Pro macro deck (Ajazz AKP05 / Mirabox N4 family) control Adobe Photoshop and Lightroom Classic on Windows. Keys run commands such as tools, undo/redo, layers, masks and Lightroom ratings or flags. The four push-and-turn knobs adjust brush settings or Develop sliders, and the touch strip shows the live values and can open a per-knob function menu. Photoshop is driven through Windows COM by default, so it needs no UXP panel or developer mode. Lightroom Classic is driven by a small Lua plugin. All communication stays on 127.0.0.1 and is protected by a per-install pairing token.

**Experimental.** This is a personal project, provided as-is with no warranty (see [License](#license)). Much of it has been tested only against fakes and mocks, not against live Adobe apps or the deck. See [Status](#status-what-is-verified-and-what-is-untested).

## Requirements

- **Hardware:** VSDInside N4 Pro (USB IDs in the AKP05 / N4 family, OpenDeck device namespace `n4`). The default layouts use 10 LCD keys (2x5, 112x112 px), 4 push-and-turn knobs, and the 800x130 touch strip as encoder feedback.
- **Software:** Windows, [OpenDeck](https://github.com/nekename/OpenDeck/releases) 2.14.3 with the AKP05 / N4 device plugin, Photoshop (COM backend), and/or Lightroom Classic. Node.js 20+ is only needed if the plugin runs from its `.cjs` entry instead of the bundled `lumendeck.exe`.
- **Optional:** the experimental device plugin fork in [`device-plugin/opendeck-akp05-lumen/`](device-plugin/opendeck-akp05-lumen/README-LUMENDECK.md) (0.12.0-lumen2). It adds strip section taps, strip swipes and live knob LED colors. Without it, LumenDeck still works with the stock device plugin, minus those extras.
- **To build from source:** [Deno](https://deno.com) 2.x and `rsvg-convert` (librsvg). `xorriso` is only needed for the optional ISO. The Lua tests use `luajit`. The device plugin fork builds with Rust (Nix flake upstream).

## Features

- Photoshop keys and knobs through Windows COM and ExtendScript: tools, undo/redo, history, layers, masks, adjustment layers, blend modes, flip/rotate, zoom, and Run Action. An optional UXP panel bridge is kept as a fallback.
- Lightroom Classic keys and knobs through a Lua plugin over localhost sockets: Develop sliders, knob pages (Tone / Range / Color / Presence), ratings, flags, presets, crop and photo navigation.
- Touch strip layouts (`picker`, `classic`, `bar`, `icon`) with configurable colors and backgrounds, plus a per-knob function picker menu.
- Dial tick coalescing, and a pending `~` marker while Photoshop is busy during a stroke.
- Optional live knob LED colors, including separate Photoshop and Lightroom colors, sent to the device plugin fork over localhost UDP.
- OpenDeck profiles for Photoshop and Lightroom, with automatic switching by foreground app.
- A simulator that imitates the Photoshop and Lightroom bridges for testing without Adobe apps.
- Custom icons: drop your own SVG or PNG glyphs into `assets/icons-custom/`.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/plugin/` | OpenDeck plugin: bridge, Photoshop COM helper, property inspector, strip layouts |
| `src/shared/` | Protocol, command catalog, config, strip/picker logic, PNG writer |
| `src/photoshop/` | Optional Photoshop UXP panel bridge (fallback backend) |
| `src/lightroom/LumenDeck.lrplugin/` | Lightroom Classic Lua plugin |
| `src/profiles/` | N4 Pro profile generation |
| `src/app-switching/` | PowerShell script and notes for per-app profile switching |
| `src/simulator/` | LumenDeck Simulator |
| `scripts/` | Build and icon generation scripts |
| `assets/icons-src/` | Generated SVG glyph sources |
| `assets/icons-custom/` | Hand-edited custom SVG glyphs (used instead of `icons-src`) |
| `data/` | Defaults, slider ranges, knob pages, shortcut data |
| `n4-leds/` | Example knob LED configs for the device plugin |
| `tests/` | Deno, Lua and PowerShell tests |
| `device-plugin/opendeck-akp05-lumen/` | Experimental GPL-3.0 fork of the OpenDeck AKP05 device plugin (separate program) |
| `verify.sh` | Format check, lint, type check, and all tests |

## Building

```bash
git clone https://github.com/Ebsolas/LumenDeck.git
cd LumenDeck

# checks and tests (on this project's dev machine the tools run inside a podman "arch" toolbox)
./verify.sh

# package the plugin, bridges, profiles and simulator into dist/
deno run -A scripts/build.ts
```

`scripts/build.ts` writes `dist/`. The two device plugin zips it bundles, the stock `opendeck-akp05.plugin.zip` and the patched `opendeck-akp05-lumen2.plugin.zip`, are optional inputs. Point it at them with environment variables, or leave them at the repo-relative defaults. A zip that is not found is skipped with a warning:

| Variable | Meaning | Default |
| --- | --- | --- |
| `LUMENDECK_STOCK_AKP05_ZIP` | Stock AKP05 device plugin zip | `reference/opendeck-akp05.plugin.zip` |
| `LUMENDECK_PATCHED_AKP05_ZIP` | Patched lumen2 device plugin zip, built from `device-plugin/opendeck-akp05-lumen/` | `device-plugin/opendeck-akp05-lumen/dist-lumen/opendeck-akp05-lumen2.plugin.zip` |
| `LUMENDECK_ARTIFACT_DIR` | Extra output folder that receives a copy of `dist/` and `deck-adobe.iso` (needs `xorriso`) | unset, so no ISO is built |

If the ISO step is skipped, `dist/` still contains everything needed to install.


## Ports and pairing

All listeners bind **127.0.0.1 only**. Clients must send a per-install token as the first message.

| Role | Default | Transport |
| --- | --- | --- |
| Photoshop COM (Windows default) | none | Helper process, newline JSON on stdin/stdout. Port 19841 is not bound. |
| Photoshop UXP fallback | `19841` | WebSocket `ws://127.0.0.1:19841` when `photoshopBackend` is `uxp` |
| Lightroom Classic → deck (state / results) | `19842` | TCP, newline JSON. Plugin listens. LR `LrSocket` mode `send` connects. |
| Deck → Lightroom Classic (commands) | `19843` | TCP, newline JSON. LR `LrSocket` mode `receive` listens. Plugin connects. |

Config (created on first plugin start):

- Windows: `%APPDATA%\LumenDeck\config.json`
- A copy `pairing.json` is written next to `config.json`. Another copy is written into the installed `*.sdPlugin` folder (OpenDeck cwd). Tests do not write `pairing.json` into the git repo.

```json
{
  "token": "<64 hex chars>",
  "photoshopBackend": "com",
  "photoshopPort": 19841,
  "lightroomPort": 19842,
  "lightroomListenPort": 19843
}
```

`photoshopBackend` is `"com"` or `"uxp"`. Default is `"com"` on Windows and `"uxp"` elsewhere. Missing key on an old file is fine (same defaults). Env `LUMENDECK_PS_BACKEND=com|uxp` overrides.

First client message:

```json
{"v":1,"type":"auth","token":"<token>","app":"photoshop"}
```

or `"app":"lightroom-classic"`. Server replies `auth_ok` or `auth_error`. Commands are `{ "v":1, "type":"cmd", "id":"1", "cmd":"ps.undo", "params":{} }`. State is `{ "v":1, "type":"state", "app":"...", "data":{} }`.

## Windows install

1. Install [OpenDeck 2.14.3](https://github.com/nekename/OpenDeck/releases) and the N4 Pro device plugin. For strip tap / long press / swipe / live knob RGB, install `opendeck-akp05-lumen2.plugin.zip` from the packaged `dist/` output (folder name matches stock). To restore stock v0.12.0, install `opendeck-akp05.plugin.zip` instead.
2. **Node.js 20+ LTS** is required if you use the `.cjs` plugin entry (`CodePath`). If `bin/lumendeck.exe` is present, OpenDeck uses `CodePathWin` and Node is not required for the deck plugin.
3. OpenDeck → Plugins → Install from file → `com.lumendeck.adobe.sdPlugin.zip`. OpenDeck 2.14.3 always replaces the existing folder of the same name (it does not compare Version). The packaged `manifest.json` `Version` is stamped `1.1.0-b<N>` so the Plugins list shows that the new zip landed. Confirm `%APPDATA%\opendeck\plugins\com.lumendeck.adobe.sdPlugin\manifest.json` Version matches `dist/VERSION`.
4. Copy the token from `%APPDATA%\LumenDeck\config.json` (plugin writes this on first launch).
5. **Photoshop (COM, default on Windows)**
   - Start Photoshop yourself. LumenDeck never launches it.
   - No UXP panel, no UXP Developer Tool, no developer mode, no Photoshop-side files.
   - If Photoshop is not running, a key or knob shows the usual alert (same as a disconnected bridge) and does not crash the plugin.
   - To use the old UXP WebSocket panel instead: set `"photoshopBackend": "uxp"` in `%APPDATA%\LumenDeck\config.json` or the property inspector, then load `com.lumendeck.photoshop/` (or the `.ccx`) in UXP Developer Tool, open **Plugins → LumenDeck**, and paste the pairing token. That path binds `ws://127.0.0.1:19841`.
6. **Lightroom Classic**
   - File → Plug-in Manager → Add → `LumenDeck.lrplugin` (or unzip `LumenDeck.lrplugin.zip`).
   - The Lua plugin reads `%APPDATA%\LumenDeck\config.json`. Enable the plugin and restart Lightroom if sockets do not connect.
7. **Profiles and per-app switching**
   - Connect the N4 Pro once so OpenDeck creates `%APPDATA%\opendeck\profiles\n4-<serial>`.
   - From the packaged output, run `app-switching/setup-app-switching.ps1` in Windows PowerShell 5.1 (no admin):

     `powershell.exe -NoProfile -ExecutionPolicy Bypass -File app-switching\setup-app-switching.ps1`

     That copies **LumenDeck Photoshop** and **LumenDeck Lightroom** into every `n4-*` device folder (and optional Layers / Library profiles for manual use), then writes `%APPDATA%\opendeck\applications.json` so OpenDeck 2.14.3 switches profiles from the foreground app. `opendeck_default` is the profile already selected on the device (usually `Default`). `Default.json` is never overwritten. Use `-Force` to replace existing LumenDeck profile files, `-Remove` to drop the app mappings (profile files stay).
   - **Reinstalling the plugin zip does not replace profiles** already copied into `%APPDATA%\opendeck\profiles\n4-*`. To pick up new icons, image paths, and strip actions, rerun:

     `powershell.exe -NoProfile -ExecutionPolicy Bypass -File app-switching\setup-app-switching.ps1 -Force`

     `-Force` overwrites the four LumenDeck `*.json` profile files (it first copies each existing file into `lumendeck-app-switching-backup-<timestamp>` under the OpenDeck dir). It does not merge per-key edits: anything you changed on those profiles is replaced. `Default.json` and other profiles are left alone. Then **restart OpenDeck** so it reloads the JSON. Needed after the strip-picker update so encoder `functionList` and `tapAction=picker` ship.
   - Restart OpenDeck. OpenDeck reads `applications.json` at startup.
   - Photoshop's Windows app name is the exe **FileDescription**, which includes the year (`Adobe Photoshop 2027` on the current install). The script detects `C:\Program Files\Adobe\Adobe Photoshop*\Photoshop.exe` and also adds the stems `Photoshop` and `Lightroom`. A future Photoshop version may need that key updated; rerun the script after upgrading.
   - Manual copy still works: `profiles/n4pro-photoshop-main.json` etc. into the `n4-*` folder, or drag actions from `profiles/layouts.txt`.
8. **Lightroom cloud (desktop)** has no plugin API. Install the Starter Pack (bundled with OpenDeck) and use `n4pro-lightroom-cloud.json`. Shortcuts only work while Lightroom is focused.

## Configure

- Ports, token, and Photoshop backend: OpenDeck property inspector on any LumenDeck action. Changing `photoshopBackend`, `photoshopPort`, `lightroomPort`, or `lightroomListenPort` **restarts the bridge listeners immediately**. The PI will not show a new port while the old one is still bound.
- You can also edit `config.json` and restart the OpenDeck plugin.
- COM mode does not listen on 19841. The Photoshop UXP fallback still only allows `ws://127.0.0.1:19841` and `ws://localhost:19841` unless you also edit the UXP `manifest.json` `requiredPermissions.network.domains`.
- Packaged OpenDeck plugin: `CodePathWin` = `bin/lumendeck.exe`, `CodePath` = `bin/plugin.cjs`.
- Photoshop **Run Action**: set action set + action name in the PI.
- Lightroom **Apply Preset**: set the preset name in the PI.
- Lightroom knob pages: the **Knob Page** key cycles Tone / Range / Color / Presence. Push a develop knob to reset that slider.
- N4 Pro touch strip: default layout is **picker** (glyph + live value, no function-name title). Global `stripLayout` may still be `classic` / `bar` / `icon`. Per-knob **strip tap** is `tapAction` (`picker` default: open a per-knob function menu; also `reset`, `toggle`, `none`; legacy `pressAction` still read). **Knob press** (`dialDown`) always resets the active function, or picks when that menu is open. **Strip long press** is `longPressAction` (`page.cycle` default) when no menu is open; a hold cancels an open menu. Per-knob `functionList` (comma-separated ids) and `menuTimeout` (seconds, default 5). Swipes: if a menu is open they scroll it; otherwise per-encoder then global `swipeLeftAction` / `swipeRightAction`. UDP port `stripSwipePort` (default 19844, `0` off). Selections persist in `%APPDATA%\LumenDeck\strip-state.json`.

## N4 Pro touch strip

The 800×130 strip is encoder LCD feedback (four 200×100 cells), not a Craft Touch Bar. OpenDeck loads custom layouts from the plugin `layouts/` folder.

**Settings** (property inspector on any LumenDeck action, or `%APPDATA%\LumenDeck\config.json`):

| Key | Default | Meaning |
| --- | --- | --- |
| `stripLayout` | `picker` | `picker` (glyph + live value, no title), `classic` (title + value, no glyph), `bar` (title + value + percentage bar), `icon` (glyph only). |
| `stripTextColor` | empty | Hex `#rgb` / `#rrggbb` for title and value. Empty keeps the renderer default. |
| `stripBarFillColor` | empty | Bar fill when layout is `bar`. |
| `stripBarBackgroundColor` | empty | Bar track when layout is `bar`. |
| `stripBackgroundColor` | `#14161a` | Per-section solid fill (1×1 PNG data URL). Global default matches the old dark tile. Per-knob override in the encoder PI (empty = use global). |
| `stripBackgroundImage` | empty | Optional per-section pixmap (plugin-relative path or data URL). Per-knob override in the encoder PI (empty = use global). |
| `tapAction` (per knob) | `picker` | Strip tap (`touchTap` from patched akp05). `picker` opens that segment’s function menu (tap again to pick). `reset`, `toggle` (min/max), `none`. Legacy `pressAction` is still read if `tapAction` is absent. Stock akp05 has no `touchTap`; a stock section tap is `dialDown` and always resets. |
| `functionList` (per knob) | shipped per action | Comma-separated function ids. Photoshop: `size`, `hardness`, `opacity`, `flow`, `zoom`, `rotate`, `history`. Lightroom: `exposure`, `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `temperature` (`temp`), `tint`, `vibrance`, `saturation`, `texture`, `clarity`, `dehaze`. Unknown ids are ignored. |
| `menuTimeout` (per knob) | `5` | Seconds until an open picker menu cancels without changing the selection (1–30). Opening or scrolling resets the timer. |
| `longPressAction` (per knob) | `page.cycle` | `touchTap.hold=true` when no menu is open. A hold cancels an open menu. `page.cycle`, `reset`, `toggle`, `none`. Never invented by a timer. |
| Knob press (`dialDown`) | always reset | Physical knob click. Always reset-to-default of the **active** function. When that knob’s menu is open, press = pick. |
| `swipeLeftAction` / `swipeRightAction` (per knob, then global) | shipped per profile; global fallback `page.prev` / `page.next` | UDP swipe from patched akp05. **If a picker menu is open, swipe scrolls that menu** (UDP has no segment index; only one menu at a time). Otherwise per-encoder override if set; else global. `page.prev` / `page.next` / `ps.undo` / `ps.redo` / `lr.photo.prev` / `lr.photo.next` / `none`. |
| `stripSwipePort` | `19844` | UDP bind on 127.0.0.1. `0` disables. |

**Shipped strip controls (after refreshing profiles):**

| Profile | Swipe left / right (menu closed) | Tap a section | Knob press | Long press |
| --- | --- | --- | --- | --- |
| LumenDeck Photoshop | Undo / Redo | Open / pick that knob’s function menu | Reset active function (pick if menu open) | Toggle min/max |
| LumenDeck Photoshop Layers | Undo / Redo | Open / pick | Reset / pick | Toggle min/max |
| LumenDeck Lightroom | Previous / next photo | Open / pick | Reset / pick | Knob page cycle |
| LumenDeck Lightroom Library | Previous / next photo | Open / pick | Reset / pick | Knob page cycle |

Default function lists (editable in the PI):

- Photoshop main: knob 1 `size,hardness,opacity,flow`; knob 2 `hardness,flow,opacity,size`; knob 3 `opacity,flow,size,hardness`; knob 4 `zoom,rotate,history`.
- Photoshop Layers: knob 1 `flow,opacity,size,hardness`; knob 2 `history,zoom,rotate`; knob 3 `rotate,zoom,history`; knob 4 `size,hardness,opacity,flow`.
- Lightroom (both pages): slot 1 exposure/contrast/highlights/shadows; slot 2 whites/blacks/texture/clarity; slot 3 temperature/tint/vibrance/saturation; slot 4 dehaze/texture/clarity/saturation.

In the menu, turning the knob or swiping **wraps** the list. Glyphs only (center larger); position is dots, not names. After a pick, that segment shows the active function’s glyph and value, and the knob drives it. A timeout cancels without changing the selection. Picks are stored in `%APPDATA%\LumenDeck\strip-state.json` keyed by `app:actionId:column`.

The 1 s swipe flash still applies when no menu is open (Undo / Redo / Prev / Next / page name). Picker layout keeps the live number and may swap the glyph; classic and bar flash as text; icon stays glyph-only. Glyph PNGs never bake a second copy of the label.

Empty text/bar color fields keep the renderer defaults. Strip background defaults to `#14161a`. `picker` is glyph + live value on the 200×100 cell. `classic` is title + live value. `icon` is the encoder state image only.

**Install / refresh:** after this plugin update, rerun `app-switching/setup-app-switching.ps1 -Force` and restart OpenDeck so the shipped encoder `functionList` / `tapAction=picker` settings land.

**Parity (short):**

| VSD Craft | Now |
| --- | --- |
| Per-section title / live value | yes (`setFeedback`) |
| Per-section icon | partial (encoder pixmap) |
| Value bar | yes (`layouts/bar.json`) |
| Background color / image per section | partial (layout pixmap) |
| Full-width / GIF background | no (akp05 tiles four images into BGPIC; no GIF) |
| Module width, transparency, borders | no |
| Tap section | yes with patched akp05 (`touchTap` opens the per-knob function picker); stock akp05 still maps to knob press (`dialDown` always resets) |
| Long press | yes with patched akp05 when HID sends a release (`hold=true`); stock akp05 has no path |
| Swipe left/right | yes with patched akp05 via localhost UDP 19844 (OpenDeck 2.14.3 has no swipe event); stock drops `0x38`/`0x39` |
| Strip as buttons / Touchbar Mode / weather | no (strip is encoder LCD, not an action host) |

Patched **opendeck-akp05 0.12.0-lumen2** forwards section taps as OpenDeck `touchscreenPress` → `touchTap`, swipes as UDP JSON to `127.0.0.1:19844`, and live knob LED JSON on `127.0.0.1:19845`. Full-width strip background is a software underlay under the four BGPIC tiles (`strip_background` in the akp05 config). GIF / Touchbar Mode / raw ARX streaming are still out of scope. LumenDeck cannot send HID; lumen2 applies LED HID when LumenDeck (or `leds.toml`) asks.

## Icons

Key, dial, strip, action-list, and menu images are **white glyphs on a transparent background** (no baked `#14161a` tile, no accent bar). OpenDeck draws `background_colour` behind the PNG (`rendererHelper.ts` fill then `drawImage`). Shipped profiles set `"background_colour": "#14161a"` and `"alignment": "bottom"` on every key and encoder state so the default look stays dark and titles sit under the glyph.

The old 3.5px Photoshop/Lightroom accent bar is no longer baked in. Runtime overlay would fight OpenDeck’s per-key image editor, so it was dropped.

SVG sources live in `assets/icons-src/` and are rendered to 112×112 PNG with `rsvg-convert`. **No text is baked into the PNGs.** OpenDeck titles are cleared (`show=false`) except where the glyph is ambiguous; those keys keep a one-word title at the bottom:

| Key | Title | Why |
| --- | --- | --- |
| Curves | Curves | Curve vs histogram |
| Levels | Levels | Histogram vs curve |
| Hue/Saturation | Hue | Abstract ring |
| Merge Down | Down | Same merge family as Visible |
| Merge Visible | Visible | Same merge family as Down |
| Cycle Blend Mode | Blend | Overlapping circles |
| Run Action | Action | Play triangle is generic |
| Knob Page | (live page name) | Tone / Range / Color / Presence |
| Tool keys | `•` while that tool is active | Selection, not a label |

Dial/strip icons are glyphs only. The picker layout draws the glyph plus the live value; classic draws the parameter name and live value as text. The function menu is glyphs and dots only. Menu and picker cells use the strip background pixmap so a custom colour or image shows around the transparent glyphs.

### Rebuild glyphs from SVG

```bash
# Full package (also stamps Version 1.1.0-b<N>)
deno run -A scripts/build.ts

# Icons only, into an output folder
deno run -A scripts/generate_icons.ts build/com.lumendeck.adobe.sdPlugin/icons
```

`assets/icons-src/<name>.svg` is the source of truth. A rebuild **does not overwrite** an SVG that already exists. Edit those files, then rebuild. To re-seed every SVG from `scripts/icon_svgs.ts` (destroys SVG edits):

```bash
LUMENDECK_OVERWRITE_SVGS=1 deno run -A scripts/generate_icons.ts build/com.lumendeck.adobe.sdPlugin/icons
```

### Custom icons

| Drop this | Where | Survives rebuild? |
| --- | --- | --- |
| Edited SVG | `assets/icons-src/<name>.svg` | Yes (existing SVGs are skipped) |
| Custom SVG | `assets/icons-custom/<name>.svg` | Yes (this folder is never generated) |
| Custom PNG | `assets/icons-custom/<name>.png` | Yes (copied over the rendered glyph; the file in this folder is not overwritten) |

PNG in `assets/icons-custom/` wins over SVG. Names match the catalog (`ps-brush.png`, `lr-exposure.png`, `plugin.png`, …). Dropping a PNG only into `dist/.../icons/` does **not** survive the next `scripts/build.ts` (that folder is rebuilt).


### User backgrounds

**Keys.** In OpenDeck, click a key → instance editor:

- **Background** — colour behind a transparent glyph (`background_colour`). Shipped default `#14161a`.
- Click or drop an image on the preview — replaces the glyph (`image_override`).
- **Solid colour** — 1×1 PNG as `image_override` (covers the glyph).

`background_colour` `#000000` is treated as no fill by OpenDeck, so use any other hex (`#14161a`, `#1a1a1a`, …).

**Touch strip.** Property inspector (any LumenDeck action) or `%APPDATA%\LumenDeck\config.json`:

- Global `stripBackgroundColor` (default `#14161a`) and `stripBackgroundImage` (plugin-relative path or data URL).
- Per knob: the encoder PI fields “This segment background color/image” override the global for that cell. Empty = global.

Those become the layout `background` pixmap, composited under the transparent glyphs **before** OpenDeck encodes the encoder tile as JPEG. The akp05 `strip_background` underlay in `%APPDATA%\opendeck-akp05\config.toml` cannot show through: OpenDeck sends opaque JPEG tiles that fully replace each 200px segment.

After this plugin update, rerun `app-switching/setup-app-switching.ps1 -Force` and restart OpenDeck so shipped `"alignment": "bottom"` and `"background_colour": "#14161a"` land on the copied profiles.

## Replace or restore the N4 Pro device plugin

The zip folder name is `com.github.ambiso.opendeck-akp05.sdPlugin` for stock, lumen1, and lumen2, so Install from file replaces the same plugin.

**Install the strip + live RGB patch (0.12.0-lumen2):**

1. OpenDeck → Plugins → Install from file → `opendeck-akp05-lumen2.plugin.zip` (from the packaged `dist/` output).
2. Leave `%APPDATA%\opendeck-akp05\config.toml` in place (`bgpic`, `vibration`, `[leds]` keep working). Optional keys: `strip_as_knob_press` (default false), `strip_swipe_port` (default 19844, `0` off), `strip_background` (JPEG/PNG/BMP underlay), `led_udp_port` (default 19845, `0` off).
3. Reconnect the deck or restart OpenDeck.

**Restore stock v0.12.0:**

1. OpenDeck → Plugins → Install from file → `opendeck-akp05.plugin.zip` (stock zip from the packaged `dist/` output).
2. Keep the same `config.toml`. Unknown lumen keys are ignored by stock.

Windows-only zip: Linux/mac device-plugin binaries are not in this build.

## LumenDeck Simulator

`LumenDeckSimulator.exe` impersonates both the Photoshop UXP panel and the Lightroom Classic plugin over the real localhost protocol, using the token in `%APPDATA%\LumenDeck\config.json`. It logs every command to the console and to a log file, keeps fake brush/slider state, and echoes `state` so the strip shows live values.

```
LumenDeckSimulator.exe
LumenDeckSimulator.exe --ui-port 19840 --log %APPDATA%\LumenDeck\simulator.log
LumenDeckSimulator.exe --config-dir D:\path\to\LumenDeck --quiet
```

Open `http://127.0.0.1:19840` (loopback only). Flags: `--ui-port`, `--log`, `--config-dir`, `--quiet`.

The UI does not expose the pairing token. Other web pages cannot drive it: Origin allowlist, CSRF header plus HttpOnly SameSite cookie, no CORS, `X-Frame-Options: DENY`.

Start the OpenDeck LumenDeck plugin first so the simulator can connect. The simulator speaks the UXP WebSocket protocol, so set `"photoshopBackend": "uxp"` (or `LUMENDECK_PS_BACKEND=uxp`) while using it. Photoshop and Lightroom should be closed, or they will compete for the same ports.

## N4 Pro knob RGB

**lumen2 of the device plugin is required** for live colors. Install `opendeck-akp05-lumen2.plugin.zip`. Stock v0.12.0 and lumen1 still only apply `[leds]` on device connect.

### Live config from LumenDeck

Property inspector on any LumenDeck action, or `%APPDATA%\LumenDeck\config.json`. When **Drive knob LEDs from LumenDeck** is No (default), LumenDeck sends nothing and the knobs stay as the device plugin set them from `config.toml` / `leds.toml`.

| PI label | Config key | Default |
| --- | --- | --- |
| Drive knob LEDs from LumenDeck | `knobLedEnabled` | `false` (send nothing) |
| Knob LED off | `knobLedOff` | `false` |
| Knob 1 color … Knob 4 color | `knobLedColors` | `["","","",""]` |
| Knob LED brightness (0–100) | `knobLedBrightness` | `100` |
| Photoshop knob 1 color (empty = default) … Photoshop knob 4 color (empty = default) | `knobLedColorsPhotoshop` | empty = use `knobLedColors` |
| Lightroom knob 1 color (empty = default) … Lightroom knob 4 color (empty = default) | `knobLedColorsLightroom` | empty = use `knobLedColors` |
| Knob LED UDP port (0 = off) | `knobLedPort` | `19845` |

The twelve color fields are color pickers. Each has a Clear button that stores `""` (per-app fields fall back to the default knob colors). Empty fields show **default** instead of a real color, because a native color input cannot be blank. Untouched values keep the hex string already in config. Brightness is a 0–100 slider with the number beside it.

Saving the PI applies immediately. LumenDeck also re-sends on plugin start and when encoder actions appear (OpenDeck app profile switch). Per-app colors use the actions currently on the deck: Photoshop profile → Photoshop colors; Lightroom profile → Lightroom colors.

UDP (127.0.0.1 only), one JSON packet:

```json
{"v":1,"src":"lumendeck","type":"leds","brightness":60,"colors":[[255,0,0],[0,255,0],[0,0,255],[255,255,0]]}
{"v":1,"src":"lumendeck","type":"leds","off":true}
```

akp05 lumen2 binds `127.0.0.1:19845` (`led_udp_port`, `0` off), clamps brightness 0–100 and four RGB triples 0–255, writes HID under the same lock as images, and reapplies the last requested state after a reconnect. Editing `leds.toml` is also applied live (mtime poll). There is no per-segment / fill-by-percentage ring.

### Device-plugin files (still work without LumenDeck)

Copy the examples in `n4-leds/` into `%APPDATA%\opendeck-akp05`. `[leds] brightness` is 0–100. `[leds.mode.Static] colors` is one RGB triple per knob. Optional `leds.toml` replaces the `[leds]` section (no `[leds]` prefix). With no Static colors and LumenDeck unset, no LED HID is sent (same as v0.12.0).

**OpenDeck exit:** firmware then shows **hardcoded red** on all knobs (the plugin does not write red RGB itself).

## Photoshop COM backend

On Windows the plugin starts `bin/ps-com-helper.ps1` with built-in Windows PowerShell 5.1 (`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass`). The helper attaches to a **running** `Photoshop.Application` (Running Object Table / `GetActiveObject`) and never calls `CreateObject` / `New-Object -ComObject`. Commands are ExtendScript via `DoJavaScript`. State for knobs and the strip is read after each command and about once a second while Photoshop is running.

| Setting | Values | Where |
| --- | --- | --- |
| `photoshopBackend` | `com` (default on Windows) or `uxp` | `%APPDATA%\LumenDeck\config.json`, property inspector, or `LUMENDECK_PS_BACKEND` |

If Photoshop is quit, the helper reports `not running` and the plugin shows an alert on the key. When Photoshop starts again, the next poll attaches. The helper is restarted with backoff if it exits.

**Dials during strokes.** Photoshop’s COM thread is busy while a mouse/pen stroke is tracked, so `DoJavaScript` is rejected (`busy`) or delayed. The helper returns `busy` quickly instead of blocking for seconds. Ticks still move the strip immediately. A `~` suffix appears only when a Photoshop command has been pending longer than about 150 ms (Photoshop is actually busy). Quick turns never show `~`, and Lightroom never does. After the stroke ends, one coalesced apply is sent (absolute SET when a timeout had been in flight) and `~` clears. Intermediate values are not replayed as a burst. Photoshop itself does not apply COM/UXP brush size/opacity/flow/hardness to the dab already being painted; the new value takes effect on the next stroke. Keyboard `[` / `]` is not simulated.

No Photoshop add-on is installed. The UXP panel is still packaged for the optional `uxp` fallback.

## Application profile switching (N4 Pro)

OpenDeck 2.14.3 already switches profiles from the foreground app using `%APPDATA%\opendeck\applications.json`. The packaged output ships ready mappings in `app-switching/`.

| Foreground app (Windows name) | Profile |
| --- | --- |
| `Adobe Photoshop 2027` (FileDescription) and stem `Photoshop` | `LumenDeck Photoshop` |
| `Adobe Lightroom Classic` and stem `Lightroom` | `LumenDeck Lightroom` |
| anything else (`opendeck_default`) | the device's current `selected_profile`, usually `Default` |

Run `app-switching/setup-app-switching.ps1` (Windows PowerShell 5.1, no admin), then restart OpenDeck. See Windows install step 7.

## Version

Current packaged plugin Version: **1.1.0-b4**. Base is `1.1.0` in `data/defaults.json`. Each `scripts/build.ts` run increments `data/build-number` and stamps `manifest.json` `Version` as `1.1.0-b<N>` (also written to `dist/VERSION`). OpenDeck 2.14.3 Install from file always replaces the existing folder; the stamp is how you confirm the new zip is the one loaded.


## Status: what is verified and what is untested

Verified in this repo (no Adobe apps, no N4 Pro, no Windows runtime):

- Protocol framing, auth (bad/missing token rejected), loopback bind
- Photoshop COM backend selection, ExtendScript command plans, helper JSON framing, not-running / crash restart / timeouts (fake helper; no Photoshop)
- Command mapping for every catalog feature
- Slider/dial clamping and Lightroom knob pages
- Lua modules under luajit with a stubbed `Lr*` API
- Plugin smoke: OpenDeck-style CLI args, `registerPlugin`, key event round trip (command reaches the mock, no `showOk`, no `showAlert`) against a fake OpenDeck WebSocket
- Strip input: `touchTap` tap/hold, stock `dialDown` fallback, UDP swipe → Lightroom page cycle or per-encoder Photoshop undo
- Strip function picker: menu state machine (open / wrap-scroll / pick / timeout cancel / persist), plugin round-trip against a fake OpenDeck socket, glyph+value layout (no title)
- Dial coalescing: ticks that arrive while a command is in flight become one follow-up call with the summed ticks
- Photoshop busy/stroke: fake helper `busy` during ticks → one final apply; strip shows the pending value with a `~` suffix; COM helper returns `busy` quickly; commands do not pile up after a timeout
- Knob LED UDP: unset config sends nothing; enabled PI/config sends clamped JSON to `127.0.0.1:19845`
- Simulator: talks to `BridgeHub` over the real protocol, CSRF/origin blocks, token never appears in the UI JSON
- Compiled Linux binary (`build/lumendeck-linux`) with the same OpenDeck-style args
- Profile JSON shape against OpenDeck 2.14.3 disk schema
- Generated PNG icons, packaged zip/ccx/iso (host build)

Untested on real hardware / Adobe:

- Photoshop COM `DoJavaScript` / attach to a live `Photoshop.Application`
- Photoshop UXP `batchPlay` descriptors inside Photoshop (UXP fallback)
- Lightroom Classic `LrSocket` / `LrDevelopController` inside Lightroom
- OpenDeck install-from-file on Windows, encoder LCD feedback on the N4 Pro strip
- Native `lumendeck.exe` on Windows (Linux compile of the same source is smoke-tested; the PE is produced with `deno compile --target x86_64-pc-windows-msvc`)
- Lightroom cloud keyboard shortcuts (Adobe helpx returned HTTP 403; marked uncertain)

## License

LumenDeck's own code and assets are licensed under the [MIT License](LICENSE), Copyright (c) 2026 Ebsolas.

`device-plugin/opendeck-akp05-lumen/` is different: it is a fork of the upstream [opendeck-akp05](https://github.com/ambiso/opendeck-akp05) device plugin and stays under **GPL-3.0**, with its own [LICENSE](device-plugin/opendeck-akp05-lumen/LICENSE). It is a separate program. It runs as its own process inside OpenDeck and exchanges small JSON messages with LumenDeck over localhost UDP (ports 19844 and 19845). It is not linked into LumenDeck, so its GPL-3.0 license does not apply to the rest of this repository.

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for dependencies, icon sources and trademarks.
