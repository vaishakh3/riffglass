# Security

## Reporting a problem

Report a suspected vulnerability privately through this repository's **Security** tab, **Report a vulnerability**. Do not open a public issue for it. Include the Riffglass version (`riffglass --help` prints it), your operating system, and the smallest project or file that shows the problem.

Riffglass is pre-release (0.1.0). Only the latest commit on `main` receives fixes; there are no maintained older versions yet, and no response time is promised.

## What Riffglass trusts

Riffglass runs on your machine with your user account's permissions. It has no account system, sends no telemetry, and contacts the network only in the two cases listed below.

| Input | How it is treated |
| --- | --- |
| `.rg` source, including packages from others | Evaluated by the Riffglass interpreter, not as JavaScript. The language has no file, network or process access. It stops with `RG303` when a fixed work budget is spent or calls nest more than 64 deep, lists are held to 4,096 elements, and mesh operations are paid for from the same budget by the faces they work on. Source can name input files for the build to read and output files to write, but only inside the project folder: a path that climbs out, an absolute path, or a link that leads outside is refused. A [test](test/hostile-project.test.mjs) builds projects that try each of these. |
| Media, fonts, subtitles, GLB, takes, replays, saves, package archives | Parsed with size limits and digest checks; a damaged file is refused with a diagnostic. A package archive's source names must be plain project-relative names: climbing, absolute and drive paths, names Windows keeps for devices (such as `con.rg`), and two names apart from case are refused, and the same test installs each such archive and checks that nothing outside the project or in the lockfile changed. See [formats](docs/formats.md) for what the damaged-input tests cover and what they do not. |
| Media and film jobs | Run the `ffmpeg` and `ffprobe` you installed, as child processes. A decoder flaw in your FFmpeg build is reachable through a media file you import. |
| A built web game | A single HTML file that runs in the player's browser. It asks the network for nothing, and carries a content security policy under which the browser refuses any request the page tries to make; the same test checks both in Chrome for three template games. The policy does not stop a link or a redirect away from the page. |

## Local servers

`riffglass studio` and `riffglass mcp --http` listen on 127.0.0.1 only and require a token generated at each launch. The MCP HTTP endpoint also checks the Host and Origin headers. Anyone who can read the token, including other programs running as you, can use the server. A [test](test/hostile-project.test.mjs) sends Studio, with writes and jobs allowed, requests that climb out of the project, follow a link outside, use a rebound host name, an empty origin, an oversized or malformed body or out-of-range sizes, and requires each to be refused with nothing outside the project changed. It sends MCP, with writes and jobs allowed, source reads, writes, resource reads and jobs (media import, capture, replay, batch render) that climb out, name a device or follow a link, and requires each to fail with `RG401`. Neither server has transport encryption, user identity or isolation between tenants; do not expose them beyond your machine.

An MCP client can read the project. It can write source files only with `--allow-write`, and start builds, imports and renders only with `--allow-jobs`. See [MCP](docs/mcp.md).

## Network use

- `riffglass package` downloads a pinned Electron runtime from GitHub releases and refuses it unless its SHA-256 matches the pinned value.
- `npm install` fetches the packages listed in [third-party notices](THIRD_PARTY_NOTICES.md).

## Known gaps

- No independent security review has been done.
- A project can still use a lot of memory. Each export is worked out apart, with its own work budget, and keeps nothing another export made. With Node.js held to 1.5 GiB, three projects that build mesh without end each stopped with `RG303` (at 1 GiB, one of them ran out of memory), and a project of twelve heavy exports built to the end within 0.9 GiB (Linux, once each). Without such a hold Node.js reclaims memory late, and the same projects reached 1 to 3 GiB. A kept test builds six exports within 400 MiB, where one of them alone does not fit in 300.
- Package archives given to `riffglass deps` and inputs above the documented size limits are not in the damaged-input tests.
- Desktop game packages are for development and internal testing: macOS packages carry an ad-hoc signature only, Windows packages are unsigned, and none is notarized.
