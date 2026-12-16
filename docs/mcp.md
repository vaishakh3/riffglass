# Riffglass MCP server

Give an MCP host access to a local Riffglass project through `riffglass mcp`. Both stdio and Streamable HTTP support the 2026-07-28 protocol and the 2025-11-25 initialization handshake. Riffglass source, diagnostics, and delivery jobs use the same compiler and runtime as the CLI. [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28) · [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)

## Connect

Run `npm ci` in the checkout, then configure your MCP host to launch this command. The example is in the common JSON format for a local stdio server. Set absolute paths to the checkout and the project you want the host to access.

```json
{
  "mcpServers": {
    "riffglass": {
      "command": "node",
      "args": [
        "/absolute/path/to/riffglass/bin/riffglass.mjs",
        "mcp",
        "--project",
        "/absolute/path/to/riffglass/templates/rover-rally"
      ]
    }
  }
}
```

A globally installed CLI can use `"command": "riffglass"` with `"mcp"` as its first argument.

### Streamable HTTP

Use this mode to connect a local MCP host to a running endpoint.

```sh
riffglass mcp --transport http --port 9788 --project /absolute/path/to/project --json
```

Use the printed `url` and `headers` as the client's Streamable HTTP configuration. The server listens at `http://127.0.0.1:9788/mcp` and generates a fresh bearer token on each launch. Without `--port`, it prints a free port. Set `RIFFGLASS_MCP_TOKEN` to reuse a token managed by your local host. The CLI names the environment variable in the output and keeps its value private. Generate a token with `node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'`.

```json
{
  "type": "http",
  "url": "http://127.0.0.1:9788/mcp",
  "headers": { "Authorization": "Bearer <your local token>" }
}
```

The local endpoint validates Host and Origin and requires the token on every request. All clients on a process share the selected project, the launch capabilities, and one job queue. Use an independent process and token for each project or capability set. Shell-launched stdio connections carry JSON-RPC on stdout. HTTP stdout prints only startup configuration. Hosted identity, transport encryption, and multi-tenant isolation remain release work. [Official MCP HTTP handler](https://ts.sdk.modelcontextprotocol.io/v2/api/%40modelcontextprotocol/server/server/createMcpHandler.html)

### Project permissions

| Launch option | Capability |
| --- | --- |
| Default | Source and project inspection, preflight, in-memory edit validation, and software PNG frame previews |
| `--allow-write` | Adds template initialization and revision-checked source-file creation and replacement |
| `--allow-jobs` | Adds project-local builds, package bundling and dependency installation, media import, scripted captures, replay checks, and single or batch film renders |
| `--allow-gpu` | With `--allow-jobs`, adds the WebGL and [WebGPU](webgpu.md) film profiles |
| `--chrome /absolute/path/to/chrome` | Selects a Chrome executable for browser renders with `--allow-gpu` |

A host controls these launch options. Source operations are confined to the selected project and apply to Riffglass source files. Jobs call the installed CLI with schema-checked arguments. Job process and artifact limits apply to both transports.

## Focused authoring

Use `--authoring` for smaller model contexts. It works over stdio and HTTP and grants no additional permissions. For example, point the client above at an empty directory with these arguments.

```sh
riffglass mcp --project ./fresh --authoring --allow-write --allow-jobs
```

1. Call `riffglass_project` for an existing project, or `riffglass_initialize({"template":"asset"})` in an empty directory. The latter returns `entry` and its `sha256`.
2. `riffglass_reference({})` gives a complete example. A `query` like `"roundedBox"` gives short signatures, `"brief"` explains the parts list, `"layoutModel"` uses named supports and proportions, `"plan"` takes precise dimensions, `"recipes"` lists editable props and `compact: false` opens manual search.
3. To start from a model plan, send a JSON string as `text` to `riffglass_patch_preview`. Use the actual entry revision. This replaces a whole module. Use a starter file you intend to replace. Add [`shots`](javascript-api.md#cut-between-views-of-the-same-model) to compose several named orbits, then change individual camera controls with a typed preview.

```json
{
  "path": "main.rg",
  "expectedSha256": "<current SHA-256>",
  "mode": "plan",
  "text": "{\"parts\":[{\"id\":\"dial\",\"shape\":\"cylinder\",\"size\":[0.3,0.05],\"at\":[0,0,0],\"color\":\"#bc7232\"}]}",
  "target": "Film",
  "frame": 0
}
```

4. Inspect the picture, then `riffglass_patch_apply` with the same arguments if the change is right. Edit the resulting `.rg` with a local replacement or a typed control. `riffglass_check({"target":"Film"})` lists controls and a `revisions` map keyed by source path. For `riffglass_control_preview` or `riffglass_control_apply` supply the exact `id`, `value`, `target` and `expectedSha256` from the control's path. Recheck after applying.
5. With jobs enabled use `riffglass_job_start` for a named build, a render or a film check. Renders accept `size`, `renderer` and one of `shot`, `frame` or `range`. Wait with `riffglass_job_wait`, handle any failure and inspect artifact links. `riffglass_job_cancel` takes the same id.

Pass `detail: true` to `project`, `check` or `job_wait` for the full result, including when a list has a `Total` field showing more entries. Use the default server for other workflows such as importing media, tracing gameplay, reading job history or resuming interrupted work. This mode shares the project's resources, compiler, locks and job store.

### Draft a model from a parts list

Use `brief` for an offline first draft of a model and its turntable. It **replaces the entire entry module**. Read the entry and its current SHA-256, then send a request like this to `riffglass_patch_preview`.

```json
{
  "mode": "brief",
  "path": "main.rg",
  "expectedSha256": "<current SHA-256>",
  "text": "A wide box base (#ab3467) and two pale spheres (#f5efda) above it. Overall height 75 cm.",
  "target": "Film",
  "frame": 0
}
```

Review the PNG. For several angles, pass `mode`, `path`, `expectedSha256` and `text` inside `draft` to `riffglass_inspect`, with `target: "Model"` outside. Neither operation saves a file. To save, send the same patch to `riffglass_patch_apply` with the reviewed target and **`previewFingerprint`** set to its returned `fingerprint`. Keep the original `expectedSha256`. The `Model` and `Film` fingerprints are different. A changed file (`RG411`) or changed target (`RG426`) requires a new review. Use `null` for the revision only if the entry is missing.

Describe 1–24 pieces using box, cylinder, cone, sphere or torus, explicit counts and `#RRGGBB` swatches. The parser accepts up to 8,192 UTF-8 bytes and 1,024 tokens. Run `riffglass draft brief.txt --json` to review the inferred inventory and placement. For unsupported requests (`RG448`) or precise dimensions, supply a JSON `plan`. Query `riffglass_reference({"compact":true,"query":"brief"})` or run `riffglass reference brief` for a short example.

### Place named parts

Use `layout` when you know which parts attach but want the tool to choose dimensions and spacing. Save this example as `parts.json`. The feet can name their support before it appears.

```json
{
  "parts": [
    {"id":"foot","shape":"box","color":"#ecbe79","proportion":"narrow","count":2,"axis":"x","on":"deck","side":"below"},
    {"id":"deck","shape":"box","color":"#1366bb","proportion":"flat"}
  ]
}
```

Run `riffglass layout parts.json` to print an editable model plan. Use `-` for standard input or add `--json` to get the result under `plan`. For source, run `riffglass layout parts.json | riffglass compose -`. Use `riffglass reference layoutModel` or `riffglass_reference({"compact":true,"query":"layoutModel"})` for the proportions and row rules.

In MCP, follow the [brief preview and save steps](#draft-a-model-from-a-parts-list) with `mode: "layout"` and the JSON above as a string in `text`. This **replaces the entire entry module**. Before saving, inspect the draft with `target: "Model"` and `contacts: true`. Both feet should touch the deck and have a gap between them. They have separate keys `copy1/foot` and `copy2/foot` and share the `color_foot` control. To save, keep the target and set `previewFingerprint` to the inspected `fingerprint`.

### Preview a direction

The existing control preview tool also accepts a short [English direction](javascript-api.md#propose-one-control-change). No new permission or model key is required. On a project made with `riffglass init bridges --template asset`, call `riffglass_control_preview` with these arguments.

```json
{ "target": "CreekCrossing", "request": "Set deck finish to #233748", "frame": 0 }
```

1. Check `status`. A `declined` result includes a reason and up to eight candidate IDs. Refine the request or switch to typed controls. A decline never changes source.
2. For `proposed`, check the literal in `patch`, the optional PNG and **all** `affectedTargets`. Both bridges use the deck finish. The tool recompiles the proposed file in memory and checks the requested target. A plan or rendering error returns a diagnostic.
3. When the change is wanted and `--allow-write` is enabled, pass the returned `apply` object **as the arguments** of `riffglass_control_apply`. It includes the value, source hash, a revision covering the source graph and both target fingerprints. On `RG411` or `RG426`, review a fresh preview. Recheck other affected exports before delivery.

The preview accepts either `request` (up to 512 UTF-16 code units) or the three typed fields `id`, `value` and `expectedSha256`. Both forms accept `fingerprint` and a zero-based `frame`. Asking for a time after a shortened film clamps to its new final frame. A write always takes typed fields. Keep all three revision pins from an English preview together.

### Preview an orbit start

For the [radio shot with the dial hidden](javascript-api.md#reveal-a-hidden-detail), launch a read-only server from the checkout root.

```sh
riffglass mcp --project radio-cuts --authoring --orbit-preview
```

`--orbit-preview` enables control sheets and adds `riffglass_orbit_preview` to either catalog over stdio or [Streamable HTTP](#streamable-http). Call `riffglass_check({"target":"Film","sheet":true})`. Find the start angle in the rows and use the returned `sheetRevision` in these arguments to `riffglass_orbit_preview`.

```json
{
  "target": "Film",
  "shot": "tune-in",
  "part": "dial",
  "control": "main.rg#start_tune_in",
  "sheetRevision": "<digest from check>",
  "size": "256x144",
  "limit": 180
}
```

Choose the exact part and start control for one shot. Match the authored aspect with even dimensions of 64–320 pixels. `limit` bounds the turn from the saved angle in whole degrees from 0 to 180.

Read `structuredContent.data`. A `declined` result explains why and offers no edit. When a search ran, `search.frames` lists the absolute frame starts and `search.checked` counts checks across all bearings. Trial zero is the saved angle. Each trial reports the minimum and median visible hit counts, the lowest visible fraction as `minimumFraction: [visible, potential]` and any rejection reason. Treat `null` as unmeasured. Use the [JavaScript API](javascript-api.md#reveal-a-hidden-detail) for individual samples.

For `proposed`, inspect `search.trials[search.winner]`, `patch`, `affectedTargets` and both PNG blocks, saved first. `shownFrames` lists up to eight pictured frames and `changedPixels` counts differences per tile excluding labels. MCP writes no pictures.

The returned `selection` pairs the control ID with its proposed value in degrees. With `--allow-write`, pass the entire `apply` object unchanged to `riffglass_control_apply` after review. After a save, a stale sheet, `RG411` or `RG426`, fetch a new sheet and preview again.

The structured reply is limited to 8 KiB. Each PNG can contain up to 1,000,000 bytes before base64 encoding. Orbit previews and `riffglass_inspect` share one cancellable worker. A busy worker or a run exceeding 45 seconds returns `RG410`. HTTP also has a 30-second socket idle timeout.

### Choose from a control sheet

For a small project, launch either mode with `--control-sheet`. The flag works over stdio and HTTP. It adds no tools or write access.

```sh
riffglass init bridges --template asset
riffglass mcp --project bridges --control-sheet
# Or use the focused catalog
riffglass mcp --project bridges --authoring --control-sheet
```

Send `riffglass_check({"target":"CreekCrossing","sheet":true})` with no other fields. Keep the returned `sheetRevision` with the target. [Rows](javascript-api.md#give-an-agent-the-available-controls) give the exact ID, type, current value and optional units, bounds, presets and other exports using that control. Use the ID and typed value in `riffglass_control_preview`. For a 6.5 metre span with the other bridge protected, send

```json
{
  "target": "CreekCrossing",
  "request": {
    "sheetRevision": "<digest from check>",
    "selection": ["main.rg#creekSpan", 6.5],
    "preserveTargets": ["CanalCrossing"]
  }
}
```

Use a number in the displayed unit, an exact string or a boolean. Send `selection: null` to decline. Optional `preserveTargets` lists up to 32 distinct export names. An unknown or affected protected export yields `declined`. Check the patch and all affected targets. With `--allow-write`, save a reviewed change by passing only the preview's `apply` object to `riffglass_control_apply`. Reopen the sheet after an edit or `RG411`, including a change to aliases or consumers. Add an existing target `fingerprint` to the preview for a separate render check (`RG426` on conflict).

Sheets read source metadata without rendering. The server returns the entire sheet or `RG429` if the structured reply exceeds 8 KiB. The same limit covers a sheet preview’s structured reply, excluding the optional PNG. A control ID over 512 characters fails a control sheet or a named part preview. For a known setting or a large project, [search focused pages](#find-a-control-without-reading-the-entire-target). Leave the flag off for the original schemas. Enabling it requires JSON Schema 2020-12 tuple support.

#### Edit a named part

To edit a mesh by its part names, send `riffglass_check({"target":"Model","sheet":"parts"})`. Each row gives the part key, field, current value, range and other affected exports. Lengths are in metres. Only controls directly bound to an unambiguous field appear. If the sheet is empty, try `sheet: true` for all reachable controls.

For example, use this entry in a fresh project.

```riffglass
const r: Length = control(0.1m, min = 0.05m, max = 0.2m, step = 0.01m)
const ink: String = control("#814732")
const Model = cylinder(r, 0.1m).paint(ink).namedPart("dial")
export Model to "model.glb"
```

To increase the diameter by 20 mm, send this to `riffglass_control_preview`. The radius changes from 0.1 m to 0.11 m. The part sheet has its own revision. Keep it separate from the control sheet revision.

```json
{
  "target": "Model",
  "request": {
    "sheetRevision": "<digest from the part sheet>",
    "part": ["dial", "diameter", "by", "+20mm"]
  }
}
```

- Use a field from the row, or `diameter` for a `radius` row. Set an absolute length with `["dial","radius","11 cm"]`. Length strings take `m`, `cm` or `mm`. A change with `"by"` needs an explicit `+` or `-`.
- Set a color with `["dial","color","#216b85"]`. Use `part: null` to decline. The same `preserveTargets` and reviewed `apply` rules apply to both sheets.
- In a terminal, run `riffglass check Model --sheet parts` or `riffglass check Model --sheet controls`. Save just the matching `request` object as a project-local UTF-8 file such as `edit.json` (up to 32 KiB). Run `riffglass propose Model --input edit.json` for the proposed literal and `riffglass inspect Model --input edit.json --compare` for saved and draft pictures. Both leave source unchanged. A `.txt` file or `-` still supplies an English direction.

#### Move a named part

With `--control-sheet`, call `riffglass_check({"target":"Model","sheet":"placements"})`. Read the current supports and copy the placement sheet’s `sheetRevision` into the request. For [the train](javascript-api.md#move-a-named-part), send this to `riffglass_control_preview`.

```json
{
  "target": "Model",
  "request": {
    "sheetRevision": "<digest from the placement sheet>",
    "move": "Could the wagon go to the right of the engine?"
  },
  "frame": 0
}
```

Omit `frame` to skip the PNG. A `declined` move returns no patch or save request. For `proposed`, check `apply.placement`. Here `child` is `wagon`, `support` is `engine` and `side` is `right`. You can also preview those three fields in place of `move`. Check `followers` for the lamp, then review `affectedTargets`, `edits` and `audit`.

Only when a different overall size is acceptable, add `"keepPartSizes": true` to the placement request. A changed `fitSize` appears in `fit` with the axis and original and proposed dimensions in metres. Check the [fitted move](javascript-api.md#keep-part-sizes) and its effect on downstream shots. The reviewed choice is part of `apply.placement`.

With `--allow-write`, pass the returned `apply` object unchanged to `riffglass_control_apply`. Saving requires the typed placement. The server reconstructs the edits, checks the source revisions and both render fingerprints, and repeats the geometry check. After a save, `RG411` or `RG426`, read a fresh placement sheet and preview again. Use one import path per edited file so the overlay and saved module affect the same exports.

#### Choose a discovery method

One [Desk edit](https://github.com/vaishakh3/riffglass/blob/main/benchmarks/mcp-sheet.mjs) changed Film from four to five seconds with the same source hash and target fingerprint in all eight runs.

| Catalog | Discovery | Rows returned | Check + preview + apply tokens |
| --- | --- | ---: | ---: |
| Standard | Full preflight | 37 | 9,349 |
| Standard | Control sheet | 37 | 2,247 |
| Focused | Control sheet | 37 | 1,820 |
| Focused | Search for `duration` | 1 | 610 |

A sheet saves 76% over full preflight when exploring this project. Preflight also describes other aspects of the target. When the setting is known, a focused search costs less than sending the full sheet.

[Both protocol versions](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/authoring/directions/mcp-sheet.json) gave the same counts for 2025-11-25 and 2026-07-28. The script tokenizes the compact `{name, arguments}` and `structuredContent` once per call with `o200k_base`. It excludes protocol envelopes, duplicate text, images, prompts and the tool catalog. In that run, before named part support, enabling the sheet added 196 tokens per catalog with writes enabled and jobs disabled. These are message sizes for a scripted edit. Run `node benchmarks/mcp-sheet.mjs --tokens DIR` in the checkout with `js-tiktoken@1.0.21` installed in `DIR`, or omit the option for bytes alone.

With named parts, `--control-sheet` adds [558 tokens or 1,898 UTF-8 bytes](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/authoring/directions/mcp-parts.json) to both catalogs on both protocols. This compares the compact JSON array of function names, descriptions and input schemas with and without the flag, using the same benchmark format with writes enabled and jobs disabled.

With typed moves, enabling `--control-sheet` adds [864 tokens or 3,025 bytes](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/authoring/directions/mcp-placements.json) to either catalog. The same Desk edit cost 9,365 tokens with standard preflight, 2,271 with a standard sheet, 1,839 with a focused sheet and 626 with focused search. This rerun measures the effect on an existing control task. Counts include changing source and render digests.

Adding the English `move` option increased that catalog difference to [964 tokens or 3,374 bytes](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/authoring/directions/mcp-move.json). This adds 100 tokens per copy of the sheet-enabled catalog. The repeated Desk edit measured 9,376, 2,281, 1,848 and 637 tokens respectively. With `keepPartSizes` the difference rose to [1,015 tokens or 3,586 bytes](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/authoring/directions/mcp-rigid.json). The same four Desk calls kept their counts.

### Find a control without reading the entire target

In `--authoring`, try `riffglass_check({"target":"Film","controls":"duration"})` on the [Desk plan](examples/desk.json). The ordinary summary stops at 32 controls. Desk’s duration is number 34 of 37. Pass the returned `id` and `fingerprint` to the preview and use `revisions[control.path]` for `expectedSha256`. Apply with the same pins. For example, set `main.rg#duration` to the number `5` in the displayed unit `s`.

- `controls` is a case-insensitive literal substring of a reachable control’s ID, label, alias or preset name, up to 512 characters. Try `"#cfg_lamp"` for a name prefix or `"row7.rg#ink31"` to disambiguate modules. An empty string matches all. Only matching rows on the page contribute source hashes. Locked package controls retain `readOnly: true`.
- Set `limit` to 1–32 (default 16). Send `nextOffset` as the next zero-based `offset` (0–256000) with the same query and target fingerprint. `controlsTotal` counts all matches. Stop when `nextOffset` is absent. The structured reply fits 8 KiB including hashes. An oversized list of aliases or presets has `metadataOmitted: true`. An individual value too large for a page has `valueOmitted: true`. Request `detail: true` alone with the target to see it.
- Adding `controls`, `offset`, `limit` or `fingerprint` selects this view. Search and paging need a target and reject `detail: true` with `RG429`. A stale target fingerprint gives `RG426`. A changed source can give `RG411` at edit time even if the target still matches. In either case repeat the search and review the change against the new pins.

#### Cost of a checked edit

The [stdio benchmark](../benchmarks/mcp-controls.mjs) checks, previews and applies one edit per fresh project. Both clients know the target and setting. The baseline uses the first summary where possible and goes straight to full detail otherwise. Each pair must produce identical control IDs, source hashes and target fingerprints. Counts below use `js-tiktoken@1.0.21` with `o200k_base` on compact JSON for each `{name, arguments}` and `structuredContent`. The results were identical over 2025-11-25 and 2026-07-28.

| Setting | Original request + reply | Filtered request + reply |
| --- | ---: | ---: |
| Desk lamp color | 235 + 1,579 = 1,814 | 240 + 386 = 626 |
| Desk duration | 227 + 8,824 = 9,051 | 227 + 387 = 614 |
| Last of 256 tiles, eight modules | 241 + 40,943 = 41,184 | 242 + 927 = 1,169 |

The `check` function schema (name, description and input parameters) grew from 98 to 173 tokens. The full focused catalog with writes enabled and jobs disabled grew from 2,512 to 2,587 tokens on 2025-11-25 and 2,519 to 2,594 on 2026-07-28. A host resending all tool definitions at each of the three steps spends 225 extra schema tokens. These are scripted message sizes. Protocol envelopes, duplicated text blocks, handshakes, previews with images and model usage are outside the count.

To reproduce both schema and message counts, install dependencies with `npm ci --ignore-scripts` in separate copies of `a07fda939` and `eb90b6145`. In the latter checkout run the following, substituting the path to the earlier checkout. Omit `--before` to compare both request patterns on a single server version.

```sh
npm install --prefix /tmp/rg-tokenizer --ignore-scripts js-tiktoken@1.0.21
node benchmarks/mcp-controls.mjs --before /path/to/a07fda939 --tokens /tmp/rg-tokenizer
```

## Author with a tool client

Start with `riffglass_reference({"compact":true})` or the [one-scene guide](author.md). Add `"query":"Mesh"` for the methods of a type, `"query":"motion"` for animation signatures or `"query":"object3d poseKey Node3D.motion"` for specific calls. This reads the checker’s function and method tables, including parameter types, order and defaults. A `?` means optional with no source literal as a default. The names before the dot denote receiver types. Call `mesh.paint("#caff69")` on a value of type `Mesh`. Follow `nextOffset` with the same query and `offset` to page through matches. Special syntax such as `control`, generic list methods and the meaning of values still require the manual.

The same guide and lookup work in a terminal, even outside a project.

```sh
riffglass reference
riffglass reference geometry
riffglass reference "object3d poseKey Node3D.motion" --json
```

- For a detailed explanation, omit `compact`. With no arguments `riffglass_reference` lists the reference topics. A `query` such as `object3d` or `tilemap` returns the sections that mention it, best match first, about 12,000 characters at a time (`nextOffset` continues). Pass `example`, such as `lamp-post`, for the complete source of an example the reference links to; the topic list names them. The reference text is also the `riffglass://language/reference` resource; the tool exists for hosts whose model can call tools but not read resources.
- In an empty selected directory, call `riffglass_initialize` with `rover-rally`, `asset`, `motion`, `game`, or `stage` when writes are enabled. Existing project files stay protected.
- Call `riffglass_project` to list exported targets, source digests, and enabled capabilities.
- Call `riffglass_check` with a target to resolve its inputs and inspect its reachable typed declarations. Video preflight also returns the rational duration, frame rate, frame count, and clip windows. Calling it without a target checks project source.
- Call `riffglass_batch_preflight` with a project-relative JSON `path` or an inline `spec` object to check each film edition before rendering. [Batch schema and partial results](batch.md)
- Call `riffglass_subtitles` with a video `target` and optional `offset` and `limit` to read exact cue intervals and text. [Subtitle interchange](subtitles.md)
- Mesh checks return `asset` with bounds, units, and named parts with their resolved colors. In the `asset` template, change the `main.rg#creekSpan` control on `CreekCrossing` to regenerate the bridge while retaining its deck finish. [Named parts and material overrides](language.md#name-mesh-parts-and-override-materials)
- Textured mesh checks also return `asset.textures` with content IDs and dimensions. A named part reports the IDs of its texture maps. The `inputs` object gives the materialized source paths and digests. [Texture inputs and bindings](language.md#map-a-texture-to-a-mesh)
- To see why a game misbehaves, call `riffglass_trace` with the game and a project input script (a rally game may leave the script out and is then driven straight at full throttle). It returns, for up to 256 ticks from `first`, the keys held, each state field that changed with its value before and after, the events emitted and the step time; a step that fails ends the trace with its error and the state it was given. It writes nothing and needs no flag.
- When a check fails, look at `diagnostics[0].context` for the expected and actual types, call, parameter and signature where available. Pass `context.reference` to the compact reference tool as `query`. Call `riffglass_fixes`, optionally with a `draft` of `{ path, text }`. It returns edits, each compiled first, for a misspelled name, method, field or enum variant (up to five spellings one edit away), a `match` missing arms, a call missing a length, time, angle, number, text or yes/no argument, an origin placeholder for a missing `Point3` when the built-in `point3` is visible, a bare number missing its unit, a misspelled argument, `import`/`include` for a module, or parentheses on an exported name. A syntax edit is marked `intent: "syntax"`. Check spelling and placeholder choices, especially positions and units, with the author’s intent in mind. A fix with `remaining` clears that error but leaves the one it names. For any other error the list is empty. When the project compiles, it returns `warnings` instead: each unused local, constant, function or `use` line, with a `fix` that removes it where one line holds it.
- Call `riffglass_source_read` for a file and its `sha256` revision. Pass that value as `expectedSha256` to `riffglass_edit_preview` along with the replacement `text`. Use `null` for a new file. A new module can be added before it is imported. The result reports whether it was reachable from the project entry during preflight.
- When source writes are enabled, call `riffglass_edit_apply` with the same argument shape. It checks the revision again before replacing the file. A stale revision produces diagnostic `RG411`.
- Use `controls` from a target check to discover authored labels, kinds, units, ranges, and revisions. Call `riffglass_control_preview` with `target`, control `id`, typed `value` in the displayed unit, and `expectedSha256`. Include the inspected `fingerprint` to check the whole target revision. An optional `frame` returns the candidate PNG with the source diff. When writes are enabled, call `riffglass_control_apply` with the same edit arguments and omit `frame`. [Control declaration contract](language.md#author-inspector-controls)
- Call [`riffglass_inspect`](inspection.md) with `{"target":"Model","views":["front","quarter","right","back"]}` or `{"target":"Film","subject":"product","count":6}`. Both profiles return one image block and a structured report. Include the checked `fingerprint` to reject stale work. Recheck a fix at the same `frames`. Use `eventFraction` for sub-tick event timing in a take.
- For a [named mesh part](inspection.md#check-a-named-part), try `riffglass_inspect` with `{"target":"Model","part":"port","views":["front","back"]}`. Check `tiles[].subject.blockers` and repeat with the same views and a guarded `draft` to test an unsaved correction.
- For a sign on a post, try `riffglass_inspect` with `{"target":"Film","frames":[20,21],"subject":"post","part":"face/letters"}`. The exact named part sets the margin and visibility measurements. Check `tiles[].flags` for [missing parts, sparse samples or occlusion](render-quality.md#check-the-framing). Other parts on the same subject can block the selected part.
- For a film, call `riffglass_preview_frame` with the target name and a zero-based frame. It returns timing and SHA-256 metadata alongside an image content block that a compatible client can display.
- Call `riffglass_camera` with `target`, `frame` and optionally the inspected `fingerprint`. It returns the camera at this frame, the base clip’s inclusive frame bounds, up to 120 motion samples and keys in both source and film seconds. A key carries a seekable `frame` only inside the visible clip. A recorded window measures its keys from the original start of the window. Send `currentOnly: true` to skip the graph. The reported eye and aim include subject tracking. Field of view, roll and any authored `shutter` use degrees. Shutter keys appear under `track: "shutter"`. Use [temporal sampling](render-quality.md#shutter-angle-by-shot) to render the blur. Coordinates, orthographic height, aperture diameter and focus use metres.
- Call `riffglass_preview_frame` with `target`, zero-based `frame` and optionally the checked `fingerprint`. Use `quality: "layout"` to check framing, `"draft"` for reduced sampling or `"authored"` (default) for the full lens and lighting at one instant. A supplied quality is echoed in the image metadata. `riffglass_control_preview` accepts the same quality when showing a proposed change. The [preview modes](studio.md#preview-and-delivery) leave delivery settings alone.
- Masked film checks describe nested overlays and mask definitions. An image matte includes its pinned source path, channel, and dimensions. A preview returns the masks and vector outlines used at the requested frame. [Mask profile](compositing.md#shape-a-picture-with-masks)
- Call `riffglass_render_estimate` with the intended render options to check dimensions, frame ranges, software sample counts, and raster work. Include `frame` for its exact exposure timestamps, or pass the inspected `fingerprint` to detect source changes. [Presets and sampling](render-quality.md)
- Call `riffglass_audio_peaks` for a waveform of the first 30 seconds. Call `riffglass_audio_meter` for sample peaks and clipping counts over a sample window of up to 30 seconds. Both accept an optional `bus` from the target check's `audioBuses`. [Meter inputs and delivery](audio-mix.md#read-or-render-a-mix-over-mcp)
- Call `riffglass_save_migration_preview` with `{"target":"DockingBay","path":"player.rgsave"}` to check a portable save and preview its upgrade. It returns the input hash, preserved tick, versions, schema change, and state field differences. The path must resolve inside the selected project. This tool is available to read-only sessions. [Save upgrade contract](language.md#upgrade-a-save)

Successful calls return a structured object with `ok`, `data`, and `diagnostics`. Riffglass tool failures return a diagnostic code, message, source location when known, and notes. The SDK independently reports schema violations.

### Local source edits

`riffglass_source_read` accepts a `path` and optional `outline: true` (48 declarations at a time with `nextOffset`), `declaration` (a top-level name), or a one-based `fromLine` and `lines` (default 40, maximum 256). The SHA-256 always covers the full file. Declaration text includes `pub`, an optional semicolon and internal comments. Line ranges work even before a module parses. Package source stays read-only.

For example, read `{"path":"main.rg","declaration":"deckFinish"}` in the asset template. Pass its revision in this shape to `riffglass_patch_preview`.

```json
{
  "path": "main.rg",
  "expectedSha256": "<sha256 from the read>",
  "mode": "replace",
  "declaration": "deckFinish",
  "find": "#4da98d",
  "text": "#30617b",
  "target": "CreekCrossing"
}
```

- `replace` matches a literal fragment exactly once within the declaration, or the file if no declaration is given. Multiple matches, including overlapping ones, fail with `RG447`. All surrounding bytes survive.
- To change several places at once, add `"also":[{"declaration":"trim","find":"0.1m","text":"0.2m"}]` to a `replace` patch. Each of up to 15 extra replacements is resolved against the same original file. They must be unambiguous and disjoint. Order does not matter. One failed match, overlap, stale revision or compile error rejects the entire patch. The [float repair](release/agent-proof/README.md#an-inspected-repair) checks two sets of pictures before saving three changes together.
- [`brief`](#draft-a-model-from-a-parts-list) accepts a short English parts list for the entry file. To apply, supply `target` (`Model` or `Film`) and its reviewed `previewFingerprint`. Omit `find`, `declaration` and `also`.
- [`layout`](#place-named-parts) takes up to 32 KiB of JSON in `text` and requires the same entry file and review as `brief`.
- `plan` takes up to 32 KiB of [model JSON](javascript-api.md#start-from-a-model-plan) as `text` and writes generated source with the same revision guard as `file`. Use neither `find` nor `declaration`. Only the resulting `.rg` file is needed afterwards. For [bundled props](javascript-api.md#start-from-an-editable-prop), try `riffglass_reference({"compact":true,"query":"ArcLamp"})`. Each argument becomes a control. For example, change `main.rg#cfg_lamp_tilt` with `riffglass_control_preview` on a lamp whose plan ID is `lamp`. Use `riffglass_check` with `detail: true` when the list exceeds 32 controls.
- `append` adds the supplied `text` exactly. Include a leading newline where needed. `file` replaces the file or creates one with `expectedSha256: null`. These two modes take neither `find` nor `declaration`.
- A `target` triggers evaluation. It is optional except when applying a `brief` or `layout`. Add `frame` for a 320 × 180 layout PNG from a video. A bad target, failed evaluation or failed frame stops the write. Without a target, the project compiles, and a new module outside the entry graph is parsed only. Check `reachable`.
- With `--allow-write`, `riffglass_patch_apply` takes the same arguments. It repeats validation under the project writer lock and checks the revision again before saving. On `RG411`, `context.currentSha256` and, when available, a short current declaration excerpt help locate changes. Read the current source, reconcile the edit and make a new proposal. External editors do not take this lock.

### Build, import, capture, and render

Inspect `shots` in the target check for named frame ranges. Set `shot` to one of those names to deliver it without renumbering the source frames. A traced segment also exposes `tracing`. Use `exr: true` for a linear plate and `passes: true` to include surface guides and Cryptomatte. The estimate reports `work.primaryRays`, optional `work.causticPhotons` and, for EXR, `work.channelBytes` before compression. [Plate semantics](path-tracing.md#linear-openexr-plates)

Call `riffglass_job_start` with one of these operation shapes.

```json
{"operation":{"kind":"build","target":"Scout"}}
{"operation":{"kind":"verify-film","path":"build/trailer.video.manifest.json","compare":true}}
{"operation":{"kind":"package","target":"DockingBay","profile":"release"}}
{"operation":{"kind":"bundle"}}
{"operation":{"kind":"deps"}}
{"operation":{"kind":"capture","target":"TimeTrial3D"}}
{"operation":{"kind":"capture","target":"TimeTrial3D","input":"drive.json"}}
{"operation":{"kind":"capture","target":"Switchyard","input":"solve.json"}}
{"operation":{"kind":"capture","target":"DockingBay","input":"solve.json","compact":true}}
{"operation":{"kind":"render","target":"Solstice","shot":"blossom","preset":"proxy","exr":true,"passes":true,"temporal":8,"shutter":82}}
{"operation":{"kind":"render","target":"CheckpointShot","range":[29,32],"pngOnly":true}}
{"operation":{"kind":"render","target":"Solstice","shot":"blossom","preset":"proxy","exr":true,"passes":true,"temporal":8,"shutter":82}}
{"operation":{"kind":"render","target":"CheckpointShot","range":[29,32],"audioOnly":true}}
{"operation":{"kind":"render","target":"DockReview","range":[12,18],"audioOnly":true,"stems":true}}
{"operation":{"kind":"render","target":"KineticSignal","preset":"1080p","spatial":2,"temporal":4,"shutter":180}}
{"operation":{"kind":"render-batch","path":"variants.json"}}
{"operation":{"kind":"ingest-font","path":"Brand-Regular.ttf"}}
{"operation":{"kind":"ingest-subtitles","path":"dialogue.vtt"}}
{"operation":{"kind":"export-subtitles","target":"CheckpointShot"}}
{"operation":{"kind":"ingest","path":"footage.mp4"}}
{"operation":{"kind":"ingest-sequence","pattern":"plates/shot-%04d.png","first":1001,"count":12,"rate":"30000/1001"}}
{"operation":{"kind":"replay","target":"TimeTrial3D","path":"takes/objects/<digest>.replay.json"}}
```

Use the exact `manifest` returned by a successful film render as `path` for `verify-film`. It checks hashes and frame timing, decodes the delivered H.264 and AAC streams and compares the audio with the master. Set `compare` to compare every movie frame with the original numbered PNGs too. Keep the frame cache for that check. Inspect `warnings` and the worst frames as well as the job status. Verification works independently of the current source, requires FFmpeg and ffprobe and never starts a render. A resumed check requires the same manifest digest.

Read the returned `id` with `riffglass_job_status` or `riffglass_job_wait`. Waiting can emit MCP progress notifications. Use `riffglass_job_cancel` to cancel work by handle, including work started by another local Studio or MCP session. One local project writer at a time can apply edits or run jobs through these interfaces. Use `riffglass_job_list` to discover current work and up to 64 recent outcomes from `build/_mcp-jobs`. Reopened sessions can retrieve those handles and their artifact links.

Media import returns a content-addressed object path and hash. Declare it with `input reel: Media = mediaFile("media/objects/…")`, check the target, and preview frames with the read-only tools. An image-sequence clip reports its original numbering and exact playback rate during inspection. A direct preview of the clip reports the sampled filename number as `sourceImage`. [Media profile](media.md)

Use `compact: true` for an authored 3D game to force [version 3](formats.md#recording-a-stage) with indexed poses and lossless asset compression. Use a player's `session.inputs.json` in place of `solve.json` in a capture operation to bake a live grid or 3D session. Place the export inside the active project and use the same game build that recorded it. [Recording and replay contract](language.md#game-controls-and-live-recordings)

Check `CheckpointRefresh` after a Rover Rally capture to read the affected binding, rig, sockets, pose channels, and recorded game version in the take segment. The segment also reports `cameraSocket` when its follow camera names a socket. A rig mismatch returns a source diagnostic through the check, preview, and delivery tools. [Appearance rebind syntax](language.md#replace-appearance-in-a-take)

Package jobs use the selected project's manifests. After installing a package, the project and target tools expose its version and archive digest. Use `riffglass_source_read` for imported modules listed with an `@package/` prefix. [Package authoring and offline builds](packages.md)

Job results include project-relative output paths. Small artifacts can also be read via the returned `riffglass://job/…/artifact/…` resource links. A resource verifies the recorded SHA-256 before returning the bytes. The attachment limit is 4 MiB per file with a 16 MiB per-job hashing budget. Large outputs remain usable at their local paths.

### Resume a job

Studio and MCP persist each accepted request before launching it. Closing the session records its unfinished jobs as `interrupted`. After a crash, the status reflects the saved request and whether its owning processes have exited. A surviving worker holds the project write slot until it exits.

Open **Jobs** in Studio and choose **Resume** for an interrupted attempt or **Retry** for a failed or cancelled one. In MCP, call `riffglass_job_resume` with `{"id":"<previous job id>"}` when `resumable` is true. The reply supplies a new handle with `retryOf` linking the previous attempt. Use the new handle to wait, cancel, or read its outputs. Each attempt requires the current session's job permissions, including GPU permission for a WebGL job.

Render, batch, build, package, capture, replay, and subtitle export jobs record a fingerprint of their resolved plans at launch. If the saved fingerprint differs from the current one, the retry fails with `RG411`. Start a new job to render that revision. An attempt that stopped before resolving its inputs can resume after the missing inputs are supplied. Frame checkpoints and artifact manifests are verified by the normal renderer. The result’s `reusedFrames` count shows how many requested frames came from verified checkpoints.

The conformance test kills an active delivery after it publishes a PNG checkpoint, reopens through a second MCP protocol version, resumes the job, and probes the resulting **13 video frames at 30000/1001 fps** and **19,680 stereo PCM sample frames**. It also checks that a retry against changed source leaves the delivered movie bytes intact. [Forced termination and recovery test](../test/mcp.test.mjs)

A delivery stages its audio and movie beside the previous files and replaces them only after every new output exists, so a job that dies during frame generation, encoding, or a batch leaves the last validated delivery byte-for-byte intact. A worker stops its own process group when its session disappears. Job ownership is checked by process ID and start time, so a reused process ID is not mistaken for a live session. Damaged journal, plan, and lease files are ignored without hiding healthy jobs, and `riffglass.job/1` histories remain readable. [Recovery tests](../test/recovery.test.mjs)

Inspect an authored game to discover its named sounds and sample counts. A capture with sound reports `sounds` and `audioCues`. Inspect a film made from that take to read each cue's sound ID, timeline bounds, source offset, speed, gain and pan. Films with sound also report the mix rate and sample count in `playbackAudio`.

Game inspection also lists reachable constant `CollisionWorld` values with their solid and sensor counts and layer masks. If a game supports saves, `save.version` and `save.migrations` expose the current version and the declared handler for each upgrade. [Collision queries](collision.md)

Desktop package jobs run with the verified local runtime on macOS arm64, Windows x64 or Linux x64. The result contains the archive path, SHA-256 and executable path inside the archive. [Desktop runtime setup](desktop.md)

### Review an unsaved change

Pass `draft` to `riffglass_inspect` with the same revision-checked patch fields used by `riffglass_patch_preview`. Put `target` and the inspection options outside `draft`. For example, read `deckFinish` in the asset template, then call the inspector.

```json
{
  "target": "CreekCrossing",
  "views": ["front", "quarter", "back"],
  "draft": {
    "path": "main.rg",
    "expectedSha256": "<sha256 returned by source_read>",
    "mode": "replace",
    "declaration": "deckFinish",
    "find": "#4da98d",
    "text": "#30617b"
  }
}
```

The result contains `draft.sha256` for the proposed file and `fingerprint` for the proposed target. It leaves the source and build tree alone. To require this result at save time, send `riffglass_patch_apply` the fields inside `draft` plus the same `target` and `previewFingerprint` set to the returned fingerprint. This also works with a target fingerprint from `riffglass_patch_preview`. The top-level `fingerprint` on an inspection request always refers to the evaluated target, including any draft.

- `expectedSha256` still guards the actual source file. `RG411` means its revision changed. Read it and reconcile before trying again.
- `previewFingerprint` also checks the selected target and its reachable dependencies before writing. `RG426` can mean an imported module changed while the edited file stayed the same. Review the new result first.
- Pinning one target does not freeze unrelated targets, external editors, or changes after the check. Serialized writers still use the project lease.

## Built-in context

| Resource or prompt | Use |
| --- | --- |
| `riffglass://language/start` | Complete minimal project source and authoring rules |
| `riffglass://language/reference` | Language and delivery reference |
| `riffglass://project/manifest` | Active project manifest |
| `riffglass://project/source/{path}` | A .rg source file. Encode a nested path as one URI component. |
| `riffglass_edit_workflow` | An agent prompt for a checked edit and preview of a named target |

Run `node --test test/mcp.test.mjs` to exercise the official MCP client against the real stdio process. The suite checks both protocol eras, discovery, source revisions, capture-to-preview, artifact reads, restart history and cancellation.

Run `RIFFGLASS_MCP_HTTP_TEST=1 node --test test/mcp-http.test.mjs` to start an ephemeral loopback server and verify both versions over HTTP. The test covers missing credentials, an unrelated Origin, a spoofed Host, request bounds, edit revisions, shared jobs, progress streaming, and a verified capture and frame preview.
