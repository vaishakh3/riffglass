# Support matrix

What Riffglass 0.1.0 is tested on, and where. "CI" means every push to `main` runs it; "by hand" means it was run once and is not repeated automatically. Anything not listed has not been tried.

## Toolchain

| Host | Node.js | Checked | How |
| --- | --- | --- | --- |
| Linux x64 (Ubuntu, GitHub runner) | 22 and 24 | Whole suite; browser, film, Studio and MCP HTTP profiles on Node 24 | CI |
| macOS 15 arm64 | 24 | Desktop packaging, film, recovery, MCP, Studio, damaged inputs | CI |
| Windows Server 2025 x64 | 24 | Desktop packaging, film, recovery, MCP, Studio, damaged inputs | CI |
| Linux arm64, macOS x64, Windows arm64 | — | Not tested | — |

`riffglass doctor` checks a machine against this page: Node.js, FFmpeg with its H.264 and AAC encoders, `ffprobe`, a Chrome that can draw WebGL2 films (and which graphics card it draws with), desktop packaging for the host, and whether the project in the folder compiles. A missing optional part is listed with what it is needed for and how to add it; only an old Node.js or a project that does not compile fails the check. `riffglass doctor --out report.json` writes the same findings to attach to a bug report: versions and the host's system, processor and memory, with no source, no environment variables and the home folder written as `~`. Where Studio or MCP jobs in the project failed or were interrupted, the last five are listed with their kind, target name, times and error message; an error message can name a project file and quote a name from your source, so read the report before you send it.

Node.js 22 is the minimum. Desktop packaging needs 22.12 or later. Films and media import need `ffmpeg` and `ffprobe` on `PATH`; FFmpeg 4.4 is the minimum, with libx264 and AAC. CI runs the media tests on 4.4 on Linux x64, and they pass by hand on 4.4.2 and 6.0.1; on 4.1.4, 4.2.2 and 4.3.2 a film with footage or see-through pictures fails to encode, while a film of opaque pictures still delivers. `riffglass doctor` reports an older FFmpeg, and a failed delivery on one says so. macOS and Windows CI use whatever FFmpeg Homebrew and Chocolatey install, which is not pinned.

## Built games and Studio in browsers

| Browser | Checked | How |
| --- | --- | --- |
| Chromium (the Playwright build) on Linux, macOS and Windows | Grid, 3D and Rally games, Studio | CI, drawing in software |
| Chrome 156 on Linux with an NVIDIA T4 | Whole suite | By hand |
| Firefox, Safari, any phone or tablet browser | Not tested | — |

Games need WebGL 2. Touch controls and 320-pixel layouts are checked in Chromium at phone viewport sizes, not on a phone.

## Graphics hardware

| Hardware | Checked |
| --- | --- |
| Software rasterizer (SwiftShader) | CI; [timings](../benchmarks/README.md) |
| NVIDIA Tesla T4, driver 580, ANGLE Vulkan | By hand; [timings](../benchmarks/README.md) |
| Apple M1 Max, Chrome 159, Metal | WebGL2 and WebGPU glass, lens and mist fixtures by hand on macOS 26.5.1 |
| Other integrated, mobile, AMD and Intel graphics | Not tested |

## Desktop game packages

| Target | Built and launched in CI | Status |
| --- | --- | --- |
| macOS arm64 (macOS 13 or later) | macOS 15 | Ad-hoc signed, not notarized |
| Windows x64 | Windows Server 2025 | Unsigned |
| Linux x64 | Ubuntu (GitHub runner), under a virtual display with unprivileged user namespaces allowed | Unsigned `.tar.gz`; see the sandbox note in [desktop.md](../desktop.md) |

## Reproducible output

[Thirty clean builds](clean-builds/linux-x64.json) of every template on Linux x64, including captured takes and rendered films, produced identical bytes for every file. Run it with `node scripts/clean-builds.mjs --films`. It has not been run on macOS or Windows, and output has not been compared between hosts or FFmpeg versions.

## What is not offered yet

- An npm release. Install from a checkout or a packed archive.
- Installers for the toolchain.
- A license. Until one is chosen, the code is published without a grant of rights to use it.
- Maintained older versions or a promised response time; see [security](../../SECURITY.md).
