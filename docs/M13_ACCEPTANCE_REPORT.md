# M13 · Architecture Time Machine

**PASS for Track A** on feature/time-machine, based on 4bd5af373c07dfd9086e5692dbbd02c4b9cbb5e3. Verified implementation fae97772933b58872dbb7dc5e2baca8696e1bf71. The following commit adds only this report and browser evidence. Cross-track acceptance remains with the coordinator. No push, deployment, branch merge, dependency install or live GitHub traffic.

## Walkthrough

Open **Time Machine** in the landing header or visit `#/history`. Choose [sample.history.json](../parallel/wave2/sample.history.json). The file is a synthetic test fixture supplied by the project and is never loaded automatically. Search for app.ts and move to sample-2. Open **Evolution** to inspect the new cycle, open test.ts or export a JSON summary. A removed path opens its earlier frame. Use the slider with arrows, Home or End. Playback runs at 0.5×, 1× or 2×, with 2.4 seconds per step at 1×. Scrubbing, inspecting evidence and interacting with the explorer pause playback. New history replaces the sequence. Leaving the route clears the history and its pin cache.

## Implementation checkpoints

- 9f53381 · M13.1. `src/history/reader.ts` checks file size before decoding UTF-8 and parsing strict v1 shapes. It checks source, identity, UTC dates, unique pins, relative paths, members, directed evidence, counters and endpoints before shared graph validation. `github.ts` validates all refs first, pins through the existing client and analyzes each immutable SHA with identical sides of the existing revision-pair reader. Commit time comes from the committer or stays unknown. A missing pin is an explicit UI gap with a requested ref, never an invented wire revision.
- 76eb7c4 · M13.2. `TimeMachine.tsx`, `layout.ts` and `history.css` integrate with Landing, Root, routes, App, GraphView and CoveragePanel. Actual metrics, colors, traversal and selection use the existing explorer. Geometry uses a shared arrangement of paths, with stable group hues. A fresh session per frame isolates rehearsal, search and navigation. Surviving focused paths or group IDs carry forward. A gap or absent selection resets focus. Reduced motion disables the entry transition.
- 4d71d21 · M13.3. `evolution.ts` and `Evidence.tsx` use diffGraphs on adjacent ready pairs, the comparison overlay and M12 cycle witnesses. A → B means A imports B. An edge key includes relation type. Cycles count strongly connected groups including self-imports. Membership changes can both end and introduce a group. Blob changes require comparable IDs.
- f7c2c6e · M13.4. `summary.ts` projects changescope.evolution.v1 JSON in selected order with pins, times, measured coverage, counts, membership, cycle paths and typed dependency evidence. No free-form notes, source bodies, raw errors or export timestamps are added. Relative names remain sensitive. This summary is separate from the input bundle and existing M8 exports.
- fae9777 · Review and verification. Strengthened parser-origin and reserved-ID validation, skipped caching incomplete downloads, kept focus marks in the visible neighborhood, corrected narrow controls and extended the browser harness. Tests live in `src/tests/m13Reader.test.ts` and `src/tests/m13Evolution.test.ts`. The frozen exchange, sample, contract test, core graph and ingestion engines, shared status, package files and workflows remain unchanged.

## Verification

Clean start on the assigned branch. Node v24.22.0, Windows 10.0.26300, Intel Core i7-14650HX, 25,459,679,232 bytes physical RAM. Playwright Core with a fresh headless Edge 159.0.4402.78 profile, SwiftShader enabled, local servers only.

| Command | Before | Implementation |
| --- | --- | --- |
| npm.cmd run typecheck | PASS | PASS |
| npm.cmd run lint | PASS | PASS |
| npm.cmd test | PASS 745/745 | PASS 755/755 in 51 files |
| npm.cmd test -- m13 | — | PASS 10/10 |
| npm.cmd run build | PASS | PASS 706.95 kB JS, 209.04 kB gzip |
| node scripts/e2e-m13.mjs 5183 | — | PASS [development results](screenshots/m13/results-5183.json) |
| node scripts/e2e-m13.mjs 4183 | — | PASS [production results](screenshots/m13/results-4183.json) |

Run the two servers in separate shells from this clone after building. The browser harness uses the provisioned tmp/node_modules/playwright-core and writes production screenshots to docs/screenshots/m13.

```powershell
npm.cmd run dev -- --host 127.0.0.1 --port 5183 --strictPort
npm.cmd run preview -- --host 127.0.0.1 --port 4183 --strictPort
```

- PASS at 1440×900 and 390×844 on both servers. Real file selection, graph hover and drill, Back, search, hop depth, Fit, navigation, selection retention and reset, rehearsal isolation, reduced motion at 390, range clicks, arrow keys, Home/End, play, pause, 2× speed, end stop, dialog Escape, linked evidence, JSON download, replacement and return to the normal demo. No page errors, unexpected destinations, renderer fallback or page overflow observed.
- PASS on supplied sample. Ordered module/edge counts 2/1, 3/3, gap, 2/1. Added test.ts, core.ts → app.ts and test.ts → core.ts. Cycle witness app.ts → core.ts → app.ts. No comparison on either side of sample-3. Reversing the first pair removed that module and both edges and ended the cycle. Direct pair parity and immutable inputs checked.
- PASS on malformed JSON, unsafe identity, empty graph and single pinned Git frame in browser. Unit negatives include oversized preflight, bad encoding, duplicate revisions, invalid UTC dates, malicious extra fields, paths, malformed coverage, parent loops, missing or reversed evidence, invalid coordinates and reserved aggregate edge IDs. A mixed-language graph from the existing builder with unresolved evidence round-tripped.
- PASS on privacy. Zero HTTP requests between local selection and completion of local checks on each run. Browser localStorage unchanged. GitHub calls intercepted with generated commit, tree and blob responses. Verified cancellation, superseding a delayed run, partial coverage, unresolved middle ref, committer timestamp, pinned replay with zero additional calls. Unit tests cover quota stop, aliases, mismatched SHA and retry after partial download.
- PASS on supplemental M12.5 production parity. Ran `node tmp/m13-parity.mjs`, a temporary copy of scripts/e2e-m125.mjs pointed at the running 4183 preview and a temporary output directory, with all assertions intact. Folder and ZIP agreed on this source tree, 174 modules and 520 imports. Coverage, insights, module navigation and rehearsal passed. Original screenshots untouched.

## Production screenshots

| View | Desktop | Mobile |
| --- | --- | --- |
| Intake | [1440](screenshots/m13/intake-1440.png) | [390](screenshots/m13/intake-390.png) |
| Baseline | [1440](screenshots/m13/overview-1440.png) | [390](screenshots/m13/overview-390.png) |
| Preserved focus | [1440](screenshots/m13/focus-1440.png) | [390](screenshots/m13/focus-390.png) |
| Evolution | [1440](screenshots/m13/evolution-1440.png) | [390](screenshots/m13/evolution-390.png) |
| Missing revision | [1440](screenshots/m13/gap-1440.png) | [390](screenshots/m13/gap-390.png) |

## Performance and review

Single observations including automation and scheduling overhead. File selection to attached cartography canvas took 121 ms desktop and 93 ms mobile in production, 347 ms and 156 ms in development. Production JS heap samples before import and after playback were 6.42 → 6.78 MB desktop and 6.42 → 7.65 MB mobile. No forced garbage collection or GPU memory measurement.

The desktop harness also generates a 609,614-byte, 20-frame linear chain growing from 100 modules and 99 edges to 119 and 118. Production reached the canvas in 133 ms and traversed 19 keyboard steps in 1,937 ms with 24.07 MB sampled JS heap afterward. Development took 249 ms and 3,260 ms with 20.86 MB afterward. These measure canvas availability, not settled animation time or peak memory.

During development typecheck caught fetch option typing and a JSX error. Lint caught nonstandard spaces. The harness initially expected extensions in breadcrumbs and used a wait predicate disallowed by production CSP. It now verifies existing extensionless labels and waits for visible revision text without changing CSP. A real Sigma zero-width exception during frame changes led to synchronous layout cleanup before detaching canvases. Mobile screenshots exposed clipped focus controls, now wrapped and checked. An independent read-only review identified cache retry, parser-origin privacy and aggregate-ID collisions. Regression tests cover each fix.

## Boundaries and integration

- The reader accepts 1–20 frames up to 32 MiB, 3,000 path-identified nodes, 512 groups, 30,000 edges and 30,000 unresolved entries per graph, with bounded strings and evidence. It deliberately rejects unsupported shapes and unsafe names. Parsing, graph validation and export are synchronous after reading. Cancellation discards stale reads and aborts network requests, but cannot interrupt synchronous CPU work. Maximum-byte stress and other browsers remain unverified.
- GitHub accepts 1–6 ordered refs in one public repository. Estimate up to 164 requests per cold revision. No credentials or redirects. At most six successful pins in route memory using the shared cache key. Named refs resolve again. Re-entering a pinned list reuses results. The browser GitHub reader uses 40-hex SHAs. Offline real frames also support 64-hex pins. File selection is independently capped per revision, so changes can reflect coverage, not actual deletions. No guarantees about ancestry, unsampled history, rename detection or runtime impact.
- Geometry falls back to per-frame placement when group membership changes, IDs conflict, or the union exceeds 100 groups or 4,000 paths. Focus and camera framing can change. The WebGL map remains visual-only. Existing large-chunk warning remains. The project-wide legacy browser matrix and live API were not run.
- **Coordinator handoff**. No shared changes requested. Verify merge base 4bd5af3, generate a real local Git history with the independent M14 CLI, check schema and validator compatibility, then rerun playback, adjacent diffs, gaps, privacy and exports after integration. Actual CLI output and merged behavior remain unverified. Stop at M13.
