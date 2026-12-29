# Drafting Table

The drawing represents two kinds of structure. Boundaries enclose related modules. Directed edges show imports. A containment mark must never look like an import.

## Paper and ink

| Element | Usage |
|---|---|
| Paper | Vellum `#F4EFE4` for the canvas and `#FBF7EE` or `#FFFDF8` for raised sheets. |
| Ink | `#1D1A15` for primary text, `#5C5345` for secondary text and `#6E6555` for quieter details. |
| Accents | Vermilion `#C8451D` marks impact and selection. Blueprint `#1F4E79` follows outgoing imports. Ochre text `#7D5510` marks synthetic provenance and green `#3F6B46` marks affirmative states. |
| Groups | The [palette](../src/graph/groupColors.ts) distributes hues by the golden angle in graph order. A group can change hue if the order changes. |
| Type | Serif headings, monospaced paths and annotations, sans-serif body copy. |
| Details | Registration marks, plate numbers, scale ticks and fine rules anchor the drawing. |

## Comparison marks

- **Added module** — Moss ring and a `+` glyph.
- **Modified content** — Ochre dashed ring and a `~` glyph when Git blob IDs differ.
- **Added import** — Moss dashed line with an arrowhead at the imported module.
- **Removed import** — Faint dashed line only when both endpoints survive. Traversal ignores this overlay.
- **Removed module** — Listed in the comparison panel and absent from the after map.

## Interaction review

- Follow a module from the overview into a group, then into focus. Preserve its identity while the [layout](../src/graph/universe.ts) changes. Check that edge direction agrees with the inspector.
- Verify label separation, camera fit and readable selection states at both desktop and mobile widths. Keep the most important labels visible when space is scarce.
- Check keyboard focus, Escape behavior, return focus after dialogs, reduced motion and the WebGL fallback. Keep counts, paths and cycle evidence available as text. The spatial canvas has [accessibility limitations](LIMITATIONS.md#browser-and-accessibility).
- Distinguish demo data from a local survey or cached revision. Pair a count with its scope, especially when input is incomplete.

See the [application styles](../src/styles.css) and [graph styles](../src/components/GraphView.css) for the current tokens and responsive rules.
