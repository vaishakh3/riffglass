# Edit Riffglass in VS Code

The extension provides syntax highlighting and starts the compiler's language server for each trusted workspace folder with a `riffglass.json` at its root.

From a clone, install the CLI and start the extension development host with a starter project.

```sh
npm ci --ignore-scripts
npm --prefix editors/vscode ci --ignore-scripts
node bin/riffglass.mjs init /tmp/riffglass-editor-demo --template game
code --extensionDevelopmentPath="$PWD/editors/vscode" /tmp/riffglass-editor-demo
```

Set these in **Preferences → Open User Settings (JSON)** in the VS Code window. Use the absolute paths printed by `command -v node` and `realpath bin/riffglass.mjs`.

```json
{
  "riffglass.executable": "/absolute/path/to/node",
  "riffglass.executableArgs": ["/absolute/path/to/riffglass/bin/riffglass.mjs"]
}
```

When `riffglass` is installed on VS Code's executable search path, the default settings run it directly. Open the Riffglass project folder and select **Trust** for a project you trust. Try hovering over `state.done` in the Switchyard template, jumping to its declaration, then renaming it. Change `width = 11` to `width = 2m` without saving to see the same unit error as the CLI.

## Standard LSP clients

Run `riffglass lsp --project /absolute/path/to/project` over stdio and associate it with `.rg` files. The server uses UTF-16 positions and accepts incremental edits. It analyzes the module graph rooted at the manifest's entry point. Open source outside that graph gets syntax diagnostics. It reports the first project error from each analysis and offers declaration completion while source is incomplete.

- Completion includes visible module declarations, language builtins and keywords. Hovers include typed declarations, fields, parameters, locals and number units.
- Definitions, references and rename follow compiler bindings across files, including annotation types and named arguments. Rename proposes a workspace edit after recompiling it and checking for accidental rebinding. The client applies the edits.
- A local, constant, function or function parameter that nothing uses is shown faded with the warning `RG801`, and a `use` line that brings in nothing used with `RG802`, in files open in the editor, once the project compiles. A quick fix removes an unused `let`, `const` or `use` that sits on one line of its own.
- Quick fixes propose nearby spellings for an unresolved declaration name, and for a misspelled method, record or event field, or enum variant from the members its type has, when the proposed replacement passes compilation. A `match` that is missing arms gets an empty arm for each, with its payload named. A call missing a length, time, angle, number, text or yes/no argument gets it by name with a placeholder value to replace, such as `depth = 1m`. A bare number where a length, time or angle belongs, as an argument or added to one, gets `m`, `s` or `deg`; the fix assumes that unit, so check it is the one you meant. The same fixes are offered in Studio and through the MCP `fixes` tool. **Format Document** normalizes indentation, spacing within a line and trailing whitespace in syntactically valid files, preserving tokens, comments, and line breaks within the file.

For a missing `Point3`, review the suggested origin before accepting it. If a local name, a module declaration or a public import shadows `point3`, the editor withholds the placeholder. Supply the intended point yourself. A note may identify a visible `Point3` by type. It cannot tell where you want the object.

## Verification

`node --test test/lsp.test.mjs` drives an installed Node process over framed JSON-RPC. It checks unsaved diagnostics, declaration identity, a rejected rename that would capture a local, versioned workspace edits, typo repair and idempotent formatting. The extension smoke test uses the installed VS Code client to exercise its normal editor commands from a clean profile.

```sh
profile=$(mktemp -d)
mkdir -p "$profile/user/User" "$profile/extensions"
node bin/riffglass.mjs init "$profile/project" --template game
node -e 'const [settings, cli] = process.argv.slice(1); require("node:fs").writeFileSync(settings, JSON.stringify({"riffglass.executable":process.execPath,"riffglass.executableArgs":[cli]}));' \
  "$profile/user/User/settings.json" "$PWD/bin/riffglass.mjs"
RIFFGLASS_EDITOR_TEST_RESULT="$profile/result" code --wait \
  --user-data-dir "$profile/user" --extensions-dir "$profile/extensions" \
  --disable-workspace-trust --skip-welcome --skip-release-notes \
  --extensionDevelopmentPath="$PWD/editors/vscode" \
  --extensionTestsPath="$PWD/editors/vscode/editor-conformance.cjs" "$profile/project"
cat "$profile/result"
```

The prototype has been exercised on VS Code 1.124.2 on macOS arm64. Platform certification is tracked with the release gates. [LSP specification](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) · [VS Code extension guide](https://code.visualstudio.com/api/language-extensions/language-server-extension-guide)
