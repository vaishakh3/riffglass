# Set film typography

Film title cards, labels, and burned-in captions can use shaped Unicode text. The default fallback stack supplies Noto Sans, Noto Sans Arabic, and Noto Sans Devanagari. An unstyled row uses the original bitmap lettering when all its characters are covered by that font. Use `.withTypography(typography())` for shaped type throughout an edit. [Bundled font revision](https://github.com/notofonts/noto-fonts/tree/ffebf8c1ee449e544955a7e813c54f9b73848eac) · [SIL Open Font License](../src/fonts/OFL.txt)

```riffglass
video Headlines {
    let style = typography(align = "start", locale = "ar", safeArea = 0.08,
        captionColor = "#f8f5e9", captionBackground = "#203134")
    let title = card("دراسة مدارية", "نشرة المحطة 23", 2s)
    let end = card("Édition française", "नमस्ते भारत", 2s).withCaption("المسار 23")
    sequence [compose([title, end]).withTypography(style)]
}
export Headlines to "film/headlines.mp4" at 30fps
```

Apply a style to one clip, or apply it to a composition to set the default for its children. A nested clip with its own style keeps that style. Use `direction = "auto"` to resolve paragraph direction from the text, or use `"ltr"` or `"rtl"` to set it explicitly. `align` accepts `"start"`, `"center"`, and `"end"`. Start is the right edge in a right-to-left row. The `locale` language tag defaults to `"und"` and enables language-specific OpenType substitutions when the font supplies them.

The `safeArea` value is the inset on each edge as a fraction of the clip's canvas or inset rectangle. It defaults to `0.05` and accepts values from 0 through 0.25. Use `\n` to start a new line in a text literal. Shaped text preserves up to four explicit lines and scales down as a block to fit its allotted area. Batch preflight reports titles, labels, and captions that cannot fit or contain unavailable glyphs. The same text layout runs in Studio's preview and software delivery. WebGL scenes composite the software-shaped caption tile over the GPU picture. [Batch preflight](batch.md) · [Pixel comparison test](../test/typography.test.mjs)

## Pin a project font

Place a licensed TrueType or OpenType file inside the project and run this from the project root.

```sh
riffglass ingest-font Brand-Regular.ttf
```

Paste the emitted `input face: Font = fontFile("fonts/objects/...")` declaration into source. Pass `[face]` as the first argument to `typography` inside a video or a function used by that video. List up to four project fonts in priority order. The bundled faces follow them in the fallback stack. No installed system font is needed.

Each object stores the original bytes at a SHA-256 path. Keep that object with the project to rebuild after the original font has been removed. Film provenance records the digest. Each face can use up to 4 MiB, and a film target supports up to 16 pinned fonts and 8 MiB in total. The supported profile is a single TTF or OTF face. Keep the font's licensing terms with any redistributed font.

An MCP host with `--allow-jobs` can start an `ingest-font` job with a project-relative `path`. The result contains the font name, object path, and SHA-256. Use `riffglass_batch_preflight` to check the result on all authored variants. [MCP job protocol](mcp.md)

## Reproduce the sample

Run the `motion` template's `variants.json` batch. It renders an English landscape edition plus accented Spanish and right-to-left Arabic portrait editions. The repository test also checks Devanagari fallback, canonical accent equivalence, tamper detection, and matching software and WebGL caption pixels. [Variant walkthrough](batch.md) · [CanvasKit paragraph API](https://github.com/google/skia/tree/main/modules/canvaskit)

## Raised lettering

Use a mesh when the text should cast shadows, appear in a reflection or belong to a game prop. For example, put brass letters on a sign.

```rg
input word: Mesh = textMesh("CAFÉ", 0.26m, 0.025m, tracking = 0.028m)
asset Sign() -> Mesh {
    let board = box(1.5m, 0.54m, 0.06m).paint("#14393e")
    let letters = word.fitWithin(1.38m, 0.26m).paint("#e6ac59").material(0.9, 0.22)
    return merge([board, letters.place(board, "front")])
}
export Sign to "sign.glb"
```

The [fitWithin](language.md#standard-functions-at-a-glance) call keeps short names at the authored height and shrinks longer names to fit the board. The depth shrinks in proportion. Placing the letters after sizing keeps their backs against the board. Review long names at the final camera distance for legibility.

The bounds center lies at the origin. One unit of height measures the span from lowest to highest visible point, including accents. A space between letters advances the next cluster. Leading and trailing whitespace does not expand the bounds. The result has planar caps, side walls and holes. A curve uses four straight segments by default. For a close-up try `steps = 8`. Use `.unwrap()` before applying a texture.

Use `fonts = [face]` to try a pinned project font first. HarfBuzz shapes one run using the first font that covers every glyph, including the bundled Noto Sans, Noto Sans Arabic and Noto Sans Devanagari fallbacks. Use separate meshes for different scripts or directions. Leave tracking at zero for connected lettering. Skia merges touching outlines and Earcut triangulates the areas around the counters. Prefer static outline fonts. Color layers and embedded bitmaps have no mesh equivalent.

The CLI builds the lettering as an input and packages only the resulting geometry in a game. Text generation during a game tick is unavailable. Each target can load up to 32 meshes from files and lettering together. A line can use 16384 outline points across 256 disconnected shapes. A shape can have 4096 faces. Shorten the line, split the design or reduce steps if it exceeds these limits. Shaping requires a project build. The standalone web playground has no font host.
