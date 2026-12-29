# M15 · Verification and hardening

Implementation at 3fdcb6adb9da7875bf1dca2d87b39de15e50c73a on integration/m13-m15. See [M14.5 integration](M14_5_ACCEPTANCE_REPORT.md) for the source branches and repaired limits. Scope ends with M15. This is an offline assessment on Windows 10.0.26300, Node 24.22.0 and Git 2.56.0.windows.2.

## Findings and changes

- Fixed two cases of CLI output that the browser could not reopen. Removed duplicated validation responsibility by using one wire validator. The independent read-only review found no remaining blocker in those changes.
- GitHub history now identifies a list overflow as a limit and only charges the byte budget for retained frames. A mocked 4,097-import case checks that the following pin still opens.
- Added a production round trip to the existing CLI fixture run. It tests both sides of each graph limit, a valid JSON file padded to exactly 32 MiB and another one byte over. It verifies ordered Git IDs, the cycle and edge changes, playback through a missing revision, keyboard recovery, download contents, unchanged local/session storage and zero page requests after loading. Padding isolates input size. It does not measure worst-case graph complexity or peak memory.
- The original M5 rerun missed three clicks in smoothly scrolling detail panels on Chromium 134. The CDP harnesses now position the target instantly before sending real pointer events, consistent with the accessibility harness. The complete M5 rerun passed. No assertions, app scrolling, graph semantics, typography or palette changed.
- Added the existing E2E_BROWSER override to the Playwright-based checks so they can use an installed Chromium-family binary. Default remains Edge.

## Repeatable offline checks

Use disposable local clones because historical scripts write screenshots. The earlier regression checkout started at 31426d5 with the instant-scroll scripts applied for M6–M8. A separate clean checkout of 3fdcb6a reran M4/M5, the build and unit suite, CLI and browser interoperability, folder/ZIP parity and dev/production M13. The intervening app change only affected GitHub revision budget handling. Legacy captures in the development checkout were left untouched.

```powershell
npm.cmd ci --offline --no-fund --no-audit
npm.cmd install --prefix tmp --offline --no-fund --no-audit playwright-core@1.51.0 fflate@0.8.3
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run build:cli
npm.cmd exec --offline -- changescope --help
$env:E2E_BROWSER="$env:LOCALAPPDATA/ms-playwright/chromium-1161/chrome-win/chrome.exe"
node scripts/m14-test.mjs --browser
node scripts/e2e-m7-a11y.mjs --skip-real
node scripts/e2e-m5.mjs --skip-real
node scripts/e2e-m6.mjs --skip-real
node scripts/e2e-m7.mjs --skip-real
node scripts/e2e-m8.mjs --skip-real
node scripts/e2e-m9.mjs --skip-real
node scripts/cancel-m10.mjs
node scripts/e2e-m125.mjs
node scripts/scale-m10.mjs --integration
```

For M11–M13, launch Vite dev and preview in separate processes on 127.0.0.1 with strictPort. On port 5174 run node scripts/e2e-m11.mjs and node scripts/e2e-m12.mjs. On preview 4174 pass --preview to each. Run node scripts/e2e-m13.mjs 5183 against dev 5183 and node scripts/e2e-m13.mjs 4183 against preview 4183.

## Real project evidence

The local CLI analyzed ChangeScope itself with history --last 20 --label ChangeScope, ending at 3fdcb6a. This selection follows first parents. The 3,814,924-byte bundle had 20 ready commits. In a production Brave session all 20 IDs, module counts, edge counts and unresolved counts matched the exported evolution summary. All 19 adjacent comparisons were present. No requests or page errors occurred after intake. The canvas appeared in 299 ms and 19 keyboard steps took 1,548 ms in one observation. [Actual evolution screen](screenshots/m15/self-20.png).

At 3fdcb6a the full committed tree gave 206 modules (149 TS, 30 JS, 27 Python), 567 edges, 212 external imports and 44 unresolved records. Partial coverage was visible. Manual checks against the pinned source included the following.

| Source | Evidence |
|---|---|
| src/history/reader.ts lines 2–3 | Two relations to src/exchange/validateHistory.ts, import and re-export |
| src/ingest/local/build.ts lines 1–2 | Imports buildGraph.ts and type-imports local/read.ts |
| scripts/m14-test.mjs line 124 | Dynamic import of scripts/e2e-m15.mjs, also shown as a new edge in the browser |
| cli/git.mjs lines 4–6 | Local edge to cli/io.mjs. Generated engine absent from the Git tree, explicitly unresolved |
| Node built-ins and third-party packages | External counts, no invented local targets |

A separate generated SHA-256 Git repository had worker.py importing helper.py, then a reverse import was added. Both 64-character commit and blob IDs survived history validation. The graph grew from one to two edges. Enforcing new cycles exited 1 as expected. This is a local smoke check only. The CI example still expects 40-character IDs.

The M4/M5 cached clsx fixture originated at lukeed/clsx 925494cf31bcd97d3337aacd34e659e80cae7fe2. It has 8 nodes, 3 edges and 4 unresolved imports. This is replay evidence. No new live requests were authorized for clsx or pallets/itsdangerous.

## Gate results

**PASS for the offline M15 scope.** No confirmed blocker remains in the tested paths. Hosted and live checks remain unverified.

| Gate | Outcome |
|---|---|
| Offline npm ci, typecheck, lint, production and CLI builds | Passed with clean lockfile install. Existing Vite size warning |
| Unit suite | 758/758 across 52 files |
| M4 via M5 | 7 passed, 3 live skips |
| M5 | 9 passed, 2 live skips |
| M6 comparisons and rules | 13 passed |
| M7 resilience and accessibility | 7 and 10 passed, including WebGL fallback, keyboard, focus, contrast, forced colors and reflow |
| M8 reports | 6 flows passed |
| M9–M10 | Folder, ZIP, simulated GitHub, cancellation, worker error, retry and scale checks passed |
| M11–M12 | 55 and 33 dev checks, 12 and 7 preview checks passed |
| M12.5 self-analysis | Tracked src/ via folder and ZIP matched on 176 modules and 529 imports including coverage and insights. Rehearsal opened. This is a narrower selection than the full Git tree |
| M13 | Dev and preview at 1440 and 390 px, no errors or unexpected requests. Both checked mocked GitHub, cache, cancellation and demo reset |
| M14 and M15 | 32 CLI invocations, package help, boundary playback and downloaded summary passed |
| CI local dry run | Separate tooling clone, offline ci --ignore-scripts, build:cli and compare 4bd5af3 to 3fdcb6a with --fail-new-cycles. Exit 0 and 28,132-byte HTML report. No workflow activation |

### Performance and remaining risks

[Recorded measurements](screenshots/m15/measurements.json) use Chromium 134.0.6998.35 on an i7-14650HX with 24 logical processors. The older scale script calls its version field edge even with an executable override. The combined evidence labels it as Chromium. Milliseconds to usable graph are individual observations. The M12.5 column uses earlier Edge 159 measurements on the same fixture sizes. Different browser versions and concurrent QA work preclude a controlled speed comparison.

| Files | Source bytes | Edges | Candidate dependents | Folder / ZIP ms | M12.5 folder / ZIP ms |
|---|---:|---:|---:|---:|---:|
| 1,000 | 1,675,002 | 849 | 749 | 1,108 / 861 | 1,110 / 843 |
| 3,000 | 5,062,102 | 2,549 | 2,249 | 2,800 / 2,572 | 2,516 / 2,019 |

- **Performance follow-up.** The 3,000-file observation was slower than M12.5. Worker parity and the expected graph counts held. The production 609,614-byte synthetic timeline reached canvas in 193 ms and took 7,263 ms for 19 keyboard steps on Chromium 134. The main JS chunk grew from 683.06 to 707.12 kB (209.10 kB gzip). No size threshold was raised.
- **Browser coverage.** Chromium 134 ran the offline suite. Brave reporting 159.0.8154.113 passed the CLI interoperability test and the real 20-commit inspection. Both use Chromium. Edge exited before Playwright could attach. Firefox, Safari, other operating systems, hardware touch and assistive-technology sessions remain unverified. The canvas remains visual-only.
- **Scope.** No live GitHub ingestion or hosted CI. Local analysis remains limited to 3,000 sources, 256 KiB per file and 6 MiB total. GitHub selection remains 160 files per revision. History supports 20 frames and 32 MiB. Static relationships cannot establish runtime breakage. Python uses a text scanner. Relative filenames, paths and import evidence can be sensitive and should be reviewed before sharing exports.
- **Next gate.** M16A and M16B are deferred by the owner. No public release work, deployment, remote push or main merge was performed.
