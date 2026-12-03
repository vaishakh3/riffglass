# Reuse Riffglass packages offline

Riffglass packages bundle source modules into a plain JSON `.rgpack` archive. A project installs selected local archives, records their hashes in its lockfile, and compiles against the pinned objects.

## Author a package

In a separate folder, create `riffglass.package.json`. Use the license for the code you are shipping.

```json
{
  "format": 1,
  "name": "panel-kit",
  "version": "1.0.0",
  "license": "MIT",
  "entry": "lib.rg"
}
```

Write your public API in `lib.rg`. Relative imports bring in the modules used by this entry.

```riffglass excerpt=examples/panel-kit/lib.rg
pub fn panel(width: Length) -> Mesh {
    return box(width, 0.5m, 0.12m).paint("#6948aa")
}
```

Run `riffglass bundle`. It checks the package and writes `build/packages/panel-kit-1.0.0.rgpack`. The same source and metadata yield the same archive hash.

## Install and use it

Copy the archive into an initialized project as `panel.rgpack`. Add the dependency to `riffglass.json`.

```json
{
  "format": 1,
  "entry": "main.rg",
  "dependencies": {
    "panel-kit": "panel.rgpack"
  }
}
```

Run `riffglass deps`, then import the package's entry module in `main.rg`.

```riffglass excerpt=examples/panel-consumer/main.rg
use "@panel-kit"
const Panel = panel(width = 2m)
export Panel to "assets/panel.glb"
```

```sh
riffglass check Panel
riffglass build Panel
```

The lockfile records the package version, archive hash, and declared license. The compiler reads the verified archive from `packages/objects/<sha256>/package.rgpack`. To rebuild offline on a fresh checkout, keep the lockfile and the pinned objects available, or keep the original archives and run `riffglass deps`. Updating an original archive takes effect when you run `deps`. Artifacts that use the package record its provenance and rebuild with the new pin. Other artifacts keep their existing cache keys.

## Tooling and limits

- The VS Code extension and other LSP clients jump to the installed source snapshot. Rename imported symbols in the package authoring project, then bundle a new version.
- MCP can `bundle` and `deps` through the opt-in job API, inspect package pins, and read imported modules such as `@panel-kit/lib.rg`. Studio opens the same module snapshot as read-only source.
- Archives contain typed Riffglass modules. Each archive can hold up to 128 modules and 4 MiB. A project can pin up to 64 direct dependencies totaling 16 MiB. A package can import its own relative modules. Transitive registry resolution and native extension interfaces remain release work.

[Offline and selective rebuild tests](../test/packages.test.mjs) · [MCP client setup](mcp.md) · [Editor setup](editor.md)
