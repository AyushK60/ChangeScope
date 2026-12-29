# M10 • Track A • bounded local processing

Tested production implementation 40b90c3fb44b695152ebcdf70d1b8fc725312879
on feature/local-scale. M9 baseline fdc86295f46c81dfacafd9b284fc65a806693bae.
No Track B code, external repository access or deployment.

## Measured scope

The selected local ceiling is 3,000 source files. GitHub remains at 160.
The first 3,000 eligible paths are selected deterministically subject to
byte budgets. The remaining files count as omissions. Inputs over 12,000
entries, archives over 16 MiB, work over 30 s or more than 25,000 local
import records fail explicitly. Each raw import counts, plus extra Python
resolution targets and parent edges. The 256 KiB per-file and 6 MiB total
limits remain. Time starts after picker selection and includes dropped entry
enumeration, worker startup, reading and graph construction. Browser-native
picker enumeration and main-thread rendering are outside this deadline.

The worker reserves bytes for batches of up to eight reads, counts ZIP output
against each reservation and reports progress every 32 files. Parsing and
resolution use the existing synchronous engine inside the disposable worker.
Source text and lookup methods do not cross back. The store checks run IDs,
validates the plain graph and rebuilds the index. Timeouts, supersession and
completion terminate the worker. Missing workers produce a visible error.
The app does not fall back to blocking analysis. Group membership is collected
once, evidence sorted once per edge and Python root checks use a Set. Reviewed
iterative graph validation, BFS, SCC and distance-ordered path counts. Rehearsal
enumeration retains the existing 8-hop and 12-path defaults. No renderer edits.

## Reproduction and results

Use the offline QA setup in [M9](M9_ACCEPTANCE_REPORT.md). Run npm.cmd run
build before browser scripts. Node v24.22.0 on Windows, Intel Core i7-14650HX,
24 logical threads, 25,459,679,232 bytes RAM. Headless Edge 159.0.4402.78
with software WebGL enabled, reduced motion and production CSP on loopback
5173. Separate browser profiles. Each result is **one observation**, with
no median or guaranteed performance. M9 and M10 analyze different counts.

1. For [M9 baseline](screenshots/m10/baseline.json) run the M10 harness
   against the M9 working tree and dist with node scripts/scale-m10.mjs --m9.
   The baseline used the harness before the added Fit hit-test and graph
   aria-label assertion. Only 160 of 1,000 analyzed, 85 edges. Folder
   1,481 ms and ZIP 494 ms. Every size above 160 showed partial coverage.
2. Run node scripts/scale-m10.mjs for [M10 raw data](screenshots/m10/scale.json).
   It generates the same TS sources for both formats across ten groups. Half
   form a chain, one quarter import the hub, one tenth form a cycle and the
   rest are isolated. For full inputs the expected edges are 0.85 × N − 1
   and changing g00/n00000.ts gives 0.75 × N − 1 candidates. The harness
   checked these independently and compared browser worker nodes, groups,
   directed edges including evidence, unresolved records and stats against
   synchronous output. It verified displayed counts, coverage, search,
   keyboard selection and Fit, rehearsal candidate counts, clear and reset.
   No renderer fallback or browser errors. 5k and 10k are partial inputs.

| Input | Source bytes | Analyzed | Edges | Candidates | Engine build / index / rehearse ms | Folder / ZIP usable ms | Folder / ZIP search ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
|100|3,722|100|84|74|45 / 1 / 6|796 / 334|32 / 25|
|500|19,142|500|424|374|23 / 1 / 7|1,069 / 869|30 / 25|
|1,000|38,417|1,000|849|749|37 / 2 / 13|2,012 / 1,403|24 / 26|
|3,000|117,517|3,000|2,549|2,249|148 / 5 / 57|6,666 / 5,369|33 / 31|
|5,000|196,617|3,000|2,250|755|127 / 4 / 25|7,710 / 3,301|26 / 36|
|10,000|394,367|3,000|1,950|752|125 / 3 / 30|11,409 / 2,843|29 / 25|

Engine measurements use Node and Vite SSR with selected in-memory sources.
Browser usable time covers file selection through visible canvas and two
animation frames. Search ends at first visible result. The raw data includes
ZIP size, selection, rehearsal and post-rehearsal JS heap samples. Heap
samples include test instrumentation and previous runs, exclude native GPU
memory and do not measure peak use. Small generated files do not establish
performance on arbitrary repositories or unusually dense graphs.

3. node scripts/cancel-m10.mjs on the same implementation produced
   [cancellation evidence](screenshots/m10/cancellation.json). A 3,000-file
   ZIP with repeated declarations was stopped during parsing at the 640-file
   progress update. Click to worker termination call took 1.9 ms. Switching
   to demo at 576 took 18.6 ms. Both retries loaded a one-module folder with
   no stale edge. Missing worker support showed an error. No browser errors.
4. node scripts/e2e-m9.mjs --m10 repeated mixed-language picker and export,
   malformed ZIP recovery, directory drop, synthetic demo and four simulated
   GitHub requests. The only storage change was the explicit tour dismissal.
   Local requests were same-origin worker assets only. The existing first-use
   tour hint covers Fit at 1440 × 950. Keyboard Fit worked, and a pointer
   click succeeded after dismissing the hint. Integration should separate
   the hint from GraphView controls. Keep B's renderer ownership intact.

[1k overview](screenshots/m10/1000.png) · [3k overview](screenshots/m10/3000.png) ·
[rehearsal](screenshots/m10/rehearsal.png) · [mobile entry](screenshots/m10/mobile.png)

Independent read-only review confirmed the measured scope and found no M10
blocker. The combined build with insights, broader browser/device matrix,
real GitHub and publication checks remain outside this track.

## PASS · final commands

npm.cmd run typecheck, npm.cmd run lint, npm.cmd test (730/730 across 45
files) and npm.cmd run build exited 0. All four Node browser commands above
exited 0. The new tests exercise timeout and stale responses, startup and
message errors, eight concurrent reads, dense record rejection, and a
3,000-node chain with 2,999 candidates and bounded path display. The
36.52 kB worker is a separate asset. Vite retains its existing large main
chunk warning. Track A stops here for coordinator review.
