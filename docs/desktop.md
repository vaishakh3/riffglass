# Package a desktop game

Riffglass wraps the same game used by `riffglass play` in a standalone desktop executable. The archive includes the renderer, meshes, sound and gameplay code. Players extract it and launch the game on the matching operating system. The game runs without a Riffglass or Node.js installation.

| Build host | Game deliverable | Build tools |
| --- | --- | --- |
| macOS arm64 | ZIP with a `.app` bundle | Node.js 22.12+ with the optional packaging dependencies, macOS `codesign` and `ditto` |
| Windows x64 | ZIP with a game `.exe` and its companion files | Node.js 22.12+ with the optional packaging dependencies, Windows `tar.exe` |
| Linux x64 | `.tar.gz` with a game executable and its companion files | Node.js 22.12+ with the optional packaging dependencies, `tar` |

Build each package on its own host. The Electron runtime floor is macOS 13. The desktop workflow exercises macOS 15 arm64 and Windows Server 2025 x64, and the conformance workflow exercises Linux x64 on Ubuntu under a virtual display. [Runtime releases and support](https://github.com/electron/electron/releases/tag/v45.5.0) · [Runner profiles](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

```sh
riffglass init docking-bay --template stage
cd docking-bay
riffglass package DockingBay
riffglass package DockingBay --profile debug --offline
```

The command writes a ZIP (on Linux a `.tar.gz`, which keeps the executable's permissions) and manifest under `build/desktop/`. The manifest records the runtime pin, project input digests, profile, application identity and ZIP hash. The JSON command result also reports the executable path inside the extracted ZIP. An unchanged package is reused only after its archive passes SHA-256 verification.

The first build fetches the pinned Electron ZIP and verifies its SHA-256. On a temporary network or server error, the CLI restarts the transfer up to twice within the original three-minute limit. An incorrect SHA-256 fails immediately. Future builds can use `--offline` with the verified ZIP in `build/_desktop/runtime/`. Use `--runtime /path/to/electron.zip` to seed that cache from an official archive you already have. MCP packaging jobs use the offline path. [Official archive checksums](https://github.com/electron/electron/releases/download/v45.5.0/SHASUMS256.txt)

Release is the default. Debug adds Chromium Developer Tools and reload under **View** and uses a separate profile for saves and controls. Both profiles run the game in a browser sandbox, serve its bundled content on an isolated origin, and keep Node.js out of the renderer. The game can download its own take, input recording, replay, or save through the native save dialog. [Controls and live recordings](language.md#game-controls-and-live-recordings) · [Electron security model](https://www.electronjs.org/docs/latest/tutorial/security) · [Package-time fuses](https://www.electronjs.org/docs/latest/tutorial/fuses)

## Game identity and saves

Set `desktop.id` and `desktop.version` in the project manifest before distributing a game. Riffglass combines that namespace with the exported declaration's identity to give each game its own storage. For example, add this field to `riffglass.json`.

```json
"desktop": {
  "id": "studio.example.arcade",
  "version": "1.2.0"
}
```

Projects without a desktop ID use a namespace derived from the project name. Keep the desktop ID, module path and declaration stable across updates to preserve the save location. Portable `.rgsave` files can be moved between compatible builds. When a game declares a conversion for the old version, the player applies it on restore and reports the upgrade. [Save format and upgrades](language.md#save-progress)

## Verify a package

Run the extracted executable with `--smoke-test` to open a hidden window and check that the packaged game renders. This mode reports JSON and exits 0 on success. Pass `--smoke-test=/absolute/path/report.json` to create a new report file. Browser storage is isolated during the smoke test.

```sh
RIFFGLASS_DESKTOP_TEST=1 node --test test/desktop.test.mjs
```

In PowerShell, set `$env:RIFFGLASS_DESKTOP_TEST = '1'` before running the test command. The test launches extracted Switchyard and Docking Bay packages, exercises software fallback, and restores a Docking Bay save after quitting the executable. It also opens a version 1 save captured with commit `4b20cbc` and plays to the dock in the new build. A simulated standard controller unlocks the gate with a remapped button, and the downloaded inputs bake into a verified take. [Native package test](../test/desktop.test.mjs)

On Linux the game keeps Chromium's sandbox on. Distributions that restrict unprivileged user namespaces, such as Ubuntu 23.10 and later, stop a sandboxed Electron application from starting until the player allows them (`sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`) or makes the package's `chrome-sandbox` owned by root with mode 4755. The CI host sets that sysctl; the package was also launched by hand on Ubuntu 22.04, which has no such restriction. A Linux package needs a display and the shared libraries Chromium loads; which packages those are on each distribution has not been listed. [Electron sandbox on Linux](https://www.electronjs.org/docs/latest/tutorial/sandbox)

These packages are for development and internal testing. macOS packages have an ad-hoc signature, and Windows and Linux packages are unsigned. Publisher signing, macOS notarization and client OS certification remain release work. [Desktop workflow](../.github/workflows/desktop.yml) · [Release gates](engineering.md)
