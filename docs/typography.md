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
