# LumenDeck device plugin fork (local, experimental, opt-in)

This folder holds a **local, experimental, opt-in fork** of the upstream
OpenDeck AKP05 / Mirabox N4 device plugin
(<https://github.com/ambiso/opendeck-akp05>), imported with its full git
history from branch `lumen-strip` at `fa80f35`. The current version is
**0.12.0-lumen2**, based on upstream v0.12.0 (`bc70d2f`).

It exists only to support LumenDeck's N4 Pro touch strip and knob LEDs:

- Strip section taps are delivered to action plugins as OpenDeck `touchTap`.
- Strip swipes are forwarded as UDP JSON to LumenDeck on `127.0.0.1:19844`.
- Knob LED colors from LumenDeck are applied live over UDP JSON on
  `127.0.0.1:19845` (`led_udp_port`, `0` disables).

The fork is not required to run stock OpenDeck. The upstream plugin README is
in [README.md](README.md). LumenDeck's install and restore steps are in the main
[README](../../README.md#replace-or-restore-the-n4-pro-device-plugin).

## License

The upstream project is licensed under **GPL-3.0**. Its [LICENSE](LICENSE) file
and copyright notices are kept unchanged in this folder. The fork stays under
the same license. The `mirajazz` dependency (MPL-2.0) is fetched from git at
build time and is not vendored here.

## Building

The upstream build uses Nix with flakes (see "Building" in
[README.md](README.md)):

```sh
nix develop
just build-linux   # static Linux binary
just build-win     # cross-compiled x86-64 Windows executable
cargo test --offline
```

The packaged LumenDeck zip is **Windows-only** (`CodePathWin`). It was built
as a Windows executable and packaged with the stock folder name
`com.github.ambiso.opendeck-akp05.sdPlugin`, so Install from file replaces the
stock plugin.

## Installing

1. In OpenDeck, go to Plugins, then Install from file, and pick
   `opendeck-akp05-lumen2.plugin.zip`.
2. Leave the existing `config.toml` in place. The optional new keys are
   `strip_as_knob_press`, `strip_swipe_port`, `strip_background` and
   `led_udp_port`.
3. Reconnect the deck or restart OpenDeck.

To go back to stock, install the upstream `opendeck-akp05.plugin.zip` the same
way.
