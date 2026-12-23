# LumenDeck v1

OpenDeck plugin plus Photoshop (UXP) and Lightroom Classic (Lua) bridges so a **VSDInside N4 Pro** (Ajazz AKP05 / Mirabox N4 family, OpenDeck device namespace `n4`) can drive Adobe apps on Windows.

Hardware used in the default layouts: **10 LCD keys** (2×5, 112×112 px), **4 push-and-turn knobs**, **800×130 touch strip as encoder feedback** (not an Infobar action slot).

## What is verified vs untested

Verified in this repo (no Adobe apps, no N4 Pro, no Windows runtime):

- Protocol framing, auth (bad/missing token rejected), loopback bind
- Command mapping for every catalog feature
- Slider/dial clamping and Lightroom knob pages
- Lua modules under luajit with a stubbed `Lr*` API
- Plugin smoke: OpenDeck-style CLI args, `registerPlugin`, key event round trip (`showOk`, no `showAlert`) against a fake OpenDeck WebSocket
- Compiled Linux binary (`build/lumendeck-linux`) with the same OpenDeck-style args
- Profile JSON shape against OpenDeck 2.14.3 disk schema
- Generated PNG icons, packaged zip/ccx/iso (host build)

Untested on real hardware / Adobe:

- Photoshop UXP `batchPlay` descriptors inside Photoshop
- Lightroom Classic `LrSocket` / `LrDevelopController` inside Lightroom
- OpenDeck install-from-file on Windows, encoder LCD feedback on the N4 Pro strip
- Native `lumendeck.exe` on Windows (Linux compile of the same source is smoke-tested; the PE is produced with `deno compile --target x86_64-pc-windows-msvc`)
- Lightroom cloud keyboard shortcuts (Adobe helpx returned HTTP 403; marked uncertain)

## Ports and pairing

All listeners bind **127.0.0.1 only**. Clients must send a per-install token as the first message.

| Role | Default | Transport |
| --- | --- | --- |
| Photoshop bridge | `19841` | WebSocket `ws://127.0.0.1:19841` |
| Lightroom Classic → deck (state / results) | `19842` | TCP, newline JSON. Plugin listens. LR `LrSocket` mode `send` connects. |
| Deck → Lightroom Classic (commands) | `19843` | TCP, newline JSON. LR `LrSocket` mode `receive` listens. Plugin connects. |

Config (created on first plugin start):

- Windows: `%APPDATA%\LumenDeck\config.json`
- A copy `pairing.json` is written next to `config.json`. Another copy is written into the installed `*.sdPlugin` folder (OpenDeck cwd). Tests do not write `pairing.json` into the git repo.

```json
{
  "token": "<64 hex chars>",
  "photoshopPort": 19841,
  "lightroomPort": 19842,
  "lightroomListenPort": 19843
}
```

First client message:

```json
{"v":1,"type":"auth","token":"<token>","app":"photoshop"}
```

or `"app":"lightroom-classic"`. Server replies `auth_ok` or `auth_error`. Commands are `{ "v":1, "type":"cmd", "id":"1", "cmd":"ps.undo", "params":{} }`. State is `{ "v":1, "type":"state", "app":"...", "data":{} }`.

## Windows install

1. Install [OpenDeck 2.14.3](https://github.com/nekename/OpenDeck/releases) and the N4 Pro device plugin (`opendeck-akp05`).
2. **Node.js 20+ LTS** is required if you use the `.cjs` plugin entry (`CodePath`). If `bin/lumendeck.exe` is present, OpenDeck uses `CodePathWin` and Node is not required for the deck plugin.
3. OpenDeck → Plugins → Install from file → `com.lumendeck.adobe.sdPlugin.zip`.
4. Confirm `%APPDATA%\opendeck\plugins\com.lumendeck.adobe.sdPlugin\` exists. Copy the token from `%APPDATA%\LumenDeck\config.json` (plugin writes this on first launch).
5. **Photoshop UXP**
   - Folder load: Adobe UXP Developer Tool → Add plugin → `com.lumendeck.photoshop/` (manifest v5) → Load.
   - Or rename/install `com.lumendeck.photoshop.ccx` (zip with `manifest.json` at the root). Offline `.ccx` sideload still needs the UXP toolchain or Creative Cloud depending on your PS version.
   - **Open the LumenDeck panel** so the bridge starts: Photoshop **Plugins → LumenDeck** (or Window → Plugins → LumenDeck, depending on your PS version). A command-only plugin does not run until you invoke a command; this build uses a panel entrypoint that connects when the panel loads.
   - Paste the pairing token from the OpenDeck property inspector (or `%APPDATA%\LumenDeck\config.json`) into the panel field and click **Save & Connect**. The token is stored in the plugin data folder as `pairing.json` and in `localStorage`.
   - Status should read **Connected**. Use **Plugins → LumenDeck: Reconnect** or the panel Reconnect button if the deck plugin restarts.
   - Optional: the data folder is Photoshop's UXP plugin data directory (`storage.localFileSystem.getDataFolder()`). On Windows you can also paste a `pairing.json` there; opening the panel and using the token field is the supported path.
6. **Lightroom Classic**
   - File → Plug-in Manager → Add → `LumenDeck.lrplugin` (or unzip `LumenDeck.lrplugin.zip`).
   - The Lua plugin reads `%APPDATA%\LumenDeck\config.json`. Enable the plugin and restart Lightroom if sockets do not connect.
7. **Profiles**
   - Connect the N4 Pro, note the device id folder under `%APPDATA%\opendeck\profiles\` (starts with `n4`).
   - Copy `profiles/n4pro-photoshop-main.json` etc. into that folder. Restart OpenDeck or switch profile.
   - If import is not offered in the UI, drag actions using the diagrams in `profiles/layouts.txt`.
8. **Lightroom cloud (desktop)** has no plugin API. Install the Starter Pack (bundled with OpenDeck) and use `n4pro-lightroom-cloud.json`. Shortcuts only work while Lightroom is focused.

## Configure

- Ports and token: OpenDeck property inspector on any LumenDeck action. Changing `photoshopPort`, `lightroomPort`, or `lightroomListenPort` **restarts the bridge listeners immediately**. The PI will not show a new port while the old one is still bound.
- You can also edit `config.json` and restart the OpenDeck plugin.
- The Photoshop UXP manifest allows `ws://127.0.0.1:19841` and `ws://localhost:19841` only. Changing the Photoshop port also requires editing `manifest.json` `requiredPermissions.network.domains`.
- Packaged OpenDeck plugin: `CodePathWin` = `bin/lumendeck.exe`, `CodePath` = `bin/plugin.cjs`.
- Photoshop **Run Action**: set action set + action name in the PI.
- Lightroom **Apply Preset**: set the preset name in the PI.
- Lightroom knob pages: the **Knob Page** key cycles Tone / Range / Color / Presence. Push a develop knob to reset that slider.

## Packaging on this machine

```bash
./verify.sh
podman exec -w ~/Projects/deck-adobe arch deno run -A scripts/build.ts
```

Artifacts land in `dist/` and `<local-path>` including `deck-adobe.iso`.
