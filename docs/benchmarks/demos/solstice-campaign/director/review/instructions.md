# Visual review

Each entry in requests.json shows a request and one pair of frames. The left half is the state before the request. The right half shows the result. Both halves come from the same instant. Inspect all 24 pairs at native resolution.

For each entry, use only that pair and its request. Score the visible work independently. Some requests repeat on different starting scenes. You may find unchanged pairs. Do not infer source history or execution method.

Return a JSON array with exactly one object per entry. Include the same id, plus fulfillment, collateral and note.

- fulfillment may be yes, partial, no or unobservable. Choose yes when all visible elements of the requested change are present. Use partial when some visible elements are present. Use no when a visible change is missing or contradicted. Choose unobservable when a still image alone cannot settle the requested change.
- collateral may be yes, no or uncertain. Mark yes for a visible unrelated change, no when you see none, and uncertain when you cannot tell. Natural highlights or reflections from a requested material change are allowed.
- note should be one short sentence naming the evidence you observed.

Judge what is visible. A frame cannot verify audio, elapsed time, animation between frames, program constraints or the exact RGB value behind a lit material. If the request mixes visible and unobservable conditions, score only the visible portion and mention any limitation in note.

Use only the files in this review folder and keep your notes independent.
