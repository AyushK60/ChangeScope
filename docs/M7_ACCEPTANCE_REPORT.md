# M7 acceptance report — reliability, security, perf/a11y, README, release

Stage deliverable (docs/ENGINEERING_GATES.md): *independent negative tests,
practical graph-size benchmarks, cold start and browser QA*, finished in two
sessions. Report written 2026-11-19 at tag `v0.9.0` (HEAD `c048501`). Every
command below was actually executed; results are quoted verbatim from logs.

## Gate commands and outcomes

```
npm run typecheck   PASS (tsc -b, clean)
npm run lint        PASS (eslint ., clean)
npm test            PASS — 666/666 tests, 40 files
npm run build       PASS — 639.89 kB JS (185.89 kB gzip) / 69.74 kB CSS (12.00 kB gzip)
node scripts/e2e-m4.mjs --skip-real   exit 0 — 7 pass, 0 fail, 0 partial
node scripts/e2e-m5.mjs               exit 0 — 10 pass, 0 fail, 1 partial (itsdangerous, NOT RUN — see below)
node scripts/e2e-m6.mjs               exit 0 — 13 pass, 0 fail (SIMULATED GitHub)
node scripts/e2e-m7.mjs               exit 0 — 7 pass, 0 fail (SIMULATED GitHub)
node scripts/e2e-m7-a11y.mjs          exit 0 — 10 pass, 0 fail (SIMULATED GitHub)
node scripts/e2e-m7-perf.mjs          exit 0 — measurements recorded (SIMULATED GitHub)
```

Results JSON: `docs/screenshots/m4|/m5|/m6|/m7|/m7-a11y|/m7-perf/e2e-results.json`.
Real GitHub API calls across both M7 sessions: **0** — every GitHub response in
every E2E script is a SIMULATED CDP-Fetch fixture, labelled in output, JSON and
script headers.

## Gate criterion evidence

1. **Independent negative tests — PASS.** `178fbe7` added 5 fuzz/hostile suites
   (110 tests: seeded fuzz over both scanners, hostile graph shapes, ingest
   budgets, storage refusal, path counting). They found and fixed 11 real
   issues (JSX-text false positive, duplicate tree-path race, typed failures,
   decoded-byte budget, BOM tsconfig, O(n²) snapshots, hostile shapes,
   storage-read refusal, `..` Python roots, iterative path counting). A later
   regression (`95ce7b5`) pins the scanner against imports after generic type
   aliases. A security layer (`39d453d`) adds CSP-in-dist verification,
   banned-API scan and token-handling tests.
2. **Practical benchmarks — PASS.** Engine (`c5f8966`): `bench-engine.ts`,
   100→10,000 modules; layout hot spot fixed 2.93 s → 0.78 s at 3,000 modules.
   Browser (`c79223c`): `e2e-m7-perf.mjs` on the 160-file cap — submit→canvas
   719/1105 ms, hover→tooltip median 14/30 ms, frame times under driven
   pan/zoom median 16.7 / p95 33.3 / worst 50.1 ms, rehearsal 364 ms, compare
   1456 ms, heap +27.8 MB. Full tables and honest reading in
   `docs/BENCHMARKS.md`.
3. **Cold start — PASS.** Fresh clone `ChangeScope-coldstart`:
   `npm ci` 53 s → typecheck → lint → test (666) → build → preview, plus a
   python-hidden/blackhole-proxy `npm test` run proving no network need.
   Static hosting verified via `scripts/serve-dist.mjs` at `/` and
   `/changescope/` (`f87301c`). CI workflow file added.
4. **Browser QA — PASS.** `e2e-m7.mjs` (7 flows, `c09c86a`): hostile names,
   WebGL-off, storage-blocked, corrupted cache, offline, run-token, rapid
   abuse — canaries, dialogs, CSP violations and console errors all zero. It
   found a real product bug (demo auto-start discarding an in-flight run),
   fixed and regression-tested.
5. **Accessibility — PASS.** `e2e-m7-a11y.mjs` (10 flows, `52a2585`):
   keyboard-only walkthrough incl. the rule editor, dialog focus
   containment/restoration, announce-once live regions, `aria-describedby`
   error links, color-encoding alternatives, full contrast sweep, 200%/320 px
   reflow, reduced motion, forced colors. Fixes: modal focus hook, focus
   rings, landing `<main>`, hover inversion (3.57→pass), `--ochre` darkened
   (4.12→pass). Lowest measured contrast values in the results JSON.
6. **README/demo — PASS.** `c7ab930`: README rewritten with 2026-11-19
   numbers only; 7 fresh screenshots captured via `scripts/e2e-m7-shots.mjs`
   (SIMULATED, <400 KB each) into `docs/screenshots/readme/`; M1-era captures
   archived with an index (tracked images 16.43 MB → 10.32 MB archived +
   6.96 MB current); package description fixed.
7. **Git release — PASS with an honest caveat.** `CHANGELOG.md` (M0–M7 with
   commit references), version 0.9.0, annotated tag `v0.9.0` (local, never
   pushed). **0.9.0, not 1.0.0, because one honest NOT RUN remains**: the
   `pallets/itsdangerous` real-repository E2E flow has never run against live
   GitHub (no seed, no owner token). 1.0.0 is an owner decision after that
   run. Owner steps are in `STATUS.md`.

## Known limitations (restated for this stage)

- The WebGL canvas is not screen-reader accessible (every fact is available as
  text; the spatial map is not — stated in README + `docs/UX_ACCEPTANCE.md`).
- Perf numbers are headless (GPU disabled): distributions, not display
  guarantees; ingest-to-paint variance ±400 ms between runs.
- One pre-existing load-sensitive test (ReDoS time bound) failed once under
  heavy parallel load and passed on every clean re-run; it was not weakened.
- Rule persistence is per-repository localStorage; comparisons inherit the
  160-file/256 KB/6 MB caps and same-repo rule.

## Next gate

M8 (evidence-backed exportable reports) is **optional and not started**;
owner approval required. Owner decisions pending: LICENSE choice, scaffold
file removal before publishing, owner-run `npm audit --omit=dev`, optional
token-based real large-repo run — all listed with steps in `STATUS.md`.
