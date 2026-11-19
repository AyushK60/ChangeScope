# M1.5 visual refinement report — Phase B2 (manager-friendly graph experience)

- Date: 2026-10-25 · Branch `main`, local only
- Scope: **Phase B2 only** ("manager-friendly graph experience & premium information design"),
  per the product owner's M1.5 requirement 3B. Phases A (continuous/solar-system transitions) and
  C (premium landing page) of the M1.5 brief are **not yet implemented** and remain open.

## Exact files modified / created

Created:
- `src/graph/groupColors.ts` — data-derived group palette (golden-angle hues, hex output for WebGL)
- `src/graph/plainLanguage.ts` — dual-audience term pairs, navigation hint, disclaimers
- `src/graph/legend.ts` — legend model (areas + connection kinds with live counts) + pure
  highlight/dim rules
- `src/components/FloatingLegend.tsx` — collapsible floating legend with hover/pin emphasis
- `src/components/ContextCard.tsx` — compact contextual card per semantic level
- `src/components/DetailsPanel.tsx` — collapsible details section below the graph + Technical mode
- `src/tests/legend.test.ts` — 12 tests (palette, legend model, highlight rules, plain-language truthfulness)

Modified:
- `src/App.tsx` — graph-first layout (hero + below-fold details), overlays, no right inspector
- `src/components/GraphView.tsx` — attribute-based legend emphasis, dynamic colors, ResizeObserver redraw
- `src/components/Inspector.tsx` — dual-audience labels, friendly stat captions, technical extras
- `src/graph/viewModel.ts` — new `cross-group` edge role (overview aggregates, group-view crossing
  edges, focus-view cross-area edges)
- `src/theme.ts` — removed hardcoded per-group colors; edge palette gains cross-group treatment
- `src/styles.css` — hero layout, floating legend/card, details section, technical-mode styles
- `src/tests/viewModel.test.ts` — cross-group role assertions

Removed: `src/components/MetricsBar.tsx` (global counts reorganized into the overview context card
and details statistics — no information lost).

## Requirement-by-requirement status

| Req | Status | Evidence |
| --- | --- | --- |
| 1. Graph as hero (~80%), no permanent inspector, details below | PASS | Hero measured at **88% of viewport height** on 1440×900 and **82%** on 390×844; right inspector removed (`inspector` testid absent); details live in a collapsible section below the fold |
| 2. Interactive floating legend, data-derived, hover/pin emphasis | PASS | Legend lists 6 areas with colors derived by `buildGroupColorMap` (unit-tested distinct hues) and connection kinds with live counts (overview: "Connections between areas (7)"); hovering "tools" emphasized the tools node + touching edge and dimmed the rest (screenshot); click pins (`aria-pressed`, "Pinned — click to release"), Esc-free unpin restores |
| 3. Plain-English alongside technical terms | PASS | Context card: "parts of the application", "parts that rely on it", "up to N parts may need checking — potential, not certain"; details headers show both ("Most relied-upon parts (highest fan-in)"); Technical switch reveals extra technical rows (verified: `display none → block`); truthfulness unit-tested (no vulnerability/risk/certainty claims) |
| 4. Progressive disclosure | PASS | Overview card: repo + revision, counts, navigation hint, size disclaimer; module card: name, uses/used-by counts, potential-impact sentence, cycle note, "Open technical details" button (opens + scrolls to details); rich lists/statistics live in the details section |
| 5. Professional presentation | PASS | Single-column calm layout, restrained legend (collapsed pill when idle), consistent hues across all views (same derived map), no new badges; footer reduced to one help line |
| 6. Verification (10 checks) | see below | |

## The 10 verification checks

1. Graph occupies most of default workspace — **PASS** (88% desktop / 82% narrow, measured).
2. Details open/close without disrupting the graph — **PASS**: canvas element and Sigma instance
   preserved across open/close (DOM identity asserted in-browser).
3. Floating legend reflects graph data — **PASS**: area labels/counts from `graph.groups`; colors
   from the derived palette (legend dots match node colors); connection rows counted from the
   current view model (adapt: overview shows only cross-group; focus adds incoming/outgoing).
4. Hovering legend entries emphasizes matching elements — **PASS** (screenshot: tools emphasized,
   touching edge highlighted, others dimmed; dimmed elements stay visible — calm, no hiding).
5. Group colors consistent across zoom levels — **PASS**: one `Map` derived once per graph feeds
   nodes, legend and inspector; pure function, unit-tested for stability.
6. Edge styling distinguishes dependency direction — **PASS (unit + M1 visual evidence)**: roles
   `incoming` (amber) / `outgoing` (cyan) / `cross-group` / `internal` are assigned in the view
   model and unit-tested; M1 browser verification showed amber/cyan rendering. No arrowheads: no
   Sigma-3 arrowhead plugin exists (`@sigma/edge-arrow` is not published); direction is carried by
   color + line weight + highlighting + explicit text, per the requirement's sanctioned list.
7. Non-technical labels truthful — **PASS** (grammar-fixed counts "28 parts of the application";
   impact always "potential"; size disclaimer visible in legend and overview card; unit-tested).
8. Technical details still accessible — **PASS** (details toggle + Technical terms switch verified).
9. Details below the graph readable — **PASS** (single-column content, sectioned headings, DOM text
   captured: repository meta, architecture-at-a-glance stats, fan-in, areas, unresolved).
10. Desktop and mobile layouts usable — **PASS** (390×844: hero 82%, legend collapses to a pill,
    context card fits 347≤390px, details collapsed, search visible; measured via DOM).

## Automated gates (exact commands, all run 2026-10-25)

- `npm run typecheck` — PASS (0 errors)
- `npm run lint` — PASS (0 problems)
- `npm run test` — PASS: **69/69** (57 prior preserved + 12 new; 2 prior assertions updated for the
  new `cross-group` role — no test was weakened)
- `npm run build` — PASS (dist 437 kB / 123 kB gzip)

## Screenshots

- `docs/archive/screenshots/m1-5/overview-graph-first.png` — graph-first workspace with floating legend +
  context card (captured before the final wording fix; corrected strings are evidenced via DOM
  text captures quoted in this report).
- `docs/archive/screenshots/m1-5/legend-highlight-tools.png` — legend hover emphasis (tools emphasized,
  rest dimmed).
- Prior M1 captures (`docs/screenshots/`) remain for reference (module focus, group view, narrow).

## Honest limitations

1. **embedded-pane degradation (verification environment, not the app)**: late in the session
   the pane's input and capture pipelines degraded — real button presses stopped reaching the page,
   screenshot capture started failing (`activity capture failed for guest`), and Sigma's
   hit-testing desynced from the presented frame. Verified-before-degradation: legend hover/pin
   emphasis (visual), layout metrics, details/technical flows, narrow layout, search dropdown via
   real keyboard. Carried from M1 real-input evidence: canvas click drill-down, search selection →
   focus, amber/cyan edge colors. The product owner should do the final visual pass in a normal
   browser (Chrome/Edge/Firefox) where none of these pane limitations exist.
2. No edge arrowheads (see req. 6 note) — revisit a custom WebGL edge program in M4 if needed.
3. Phases A and C of the M1.5 brief are still open (see top).

## Git

- Base: `96500b1` (M1) · This phase: `feat(m1.5-b2): ...` (see `git log --oneline -3`)
- Working tree clean after commit; nothing pushed.
