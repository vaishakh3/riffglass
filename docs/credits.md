# Licenses and credits

A project can say who made it, under which license it is released, and which license each outside file it uses came with. Riffglass writes this beside every output and can check that no outside file is left without a credit.

## Declare them

Add any of these to `riffglass.json`:

```json
{
  "format": 1,
  "entry": "main.rg",
  "license": "CC-BY-4.0",
  "author": "Asha Rao",
  "credits": {
    "props/crate.glb": {
      "title": "Crate",
      "author": "B. Lender",
      "license": "CC0-1.0",
      "source": "https://example.org/crate"
    }
  }
}
```

- `license` is a license name or SPDX expression, such as `MIT` or `CC-BY-4.0`.
- `author` is one line.
- `credits` maps a project path, exactly as the source names it in `meshFile`, `mediaFile`, `fontFile` and the like, to that file's `license` (required) and optional `title`, `author` and `source`.

A package's license comes from its own `riffglass.package.json` and is pinned in the lockfile; it needs no entry here.

## Where they go

- Every build and delivery manifest gains a `legal` record: the project's `license` and `author`, and a `credits` list of the credited files that target uses. Packages are already listed under `packages` with their licenses.
- A built GLB carries one line in the glTF `asset.copyright` field, such as `Asha Rao, CC-BY-4.0. Uses Crate by B. Lender (CC0-1.0)`.
- A delivered MP4 carries the same line in its `copyright` tag.
- A built game's page carries it in a `copyright` meta tag in its head, and so does the page inside a desktop package.
- A delivered WAV, master or stem, carries it as the `ICOP` entry of a `LIST INFO` chunk placed after the samples, so the sound still starts at byte 44. A program that assumes a WAV ends with its samples must read the `data` chunk's length instead.
- A built game shows a **Credits** list under the game: the project's author and license, then each credited file with its author, license and source. A source address is shown as text, not a link.
- A desktop package has a `CREDITS.txt` beside Electron's `LICENSE` with the same entries and each package's license.
- Changing a license or credit rebuilds the outputs it is written into. A game's saves, takes and replays stay valid.

The **Credits** list is in English and is not part of a game's own menu. `CREDITS.txt` names licenses; it does not include their text.

## Check them

```sh
riffglass credits
riffglass credits --check
```

`riffglass credits` lists the project's license, each package with its license, and each outside file with the targets that use it and its credit. With `--check` it exits with status 1 when a used file has no credit, or when a credit names a file no target uses, which is most often a mistyped path. `--json` prints the same as data.

Riffglass does not judge whether licenses are compatible, whether a license name is a real one, or whether a credit is true. A take recorded by the project is counted as the project's own work.
