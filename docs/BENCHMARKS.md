# Local analysis benchmarks

How long does it take to get from a selected repository to a map, then to a list of files worth checking? These are production preview measurements on synthetic TypeScript sources. Each cell is the median of three runs, rounded to milliseconds.

| Files | Source bytes | Edges | Input | Processing | Graph | Search | Rehearsal |
| ---: | ---: | ---: | :--- | ---: | ---: | ---: | ---: |
| 100 | 161,249 | 84 | Folder | 117 | 567 | 24 | 25 |
| 100 | 161,249 | 84 | ZIP | 117 | 564 | 30 | 25 |
| 500 | 812,489 | 424 | Folder | 390 | 886 | 23 | 27 |
| 500 | 812,489 | 424 | ZIP | 368 | 886 | 29 | 28 |
| 1,000 | 1,626,659 | 849 | Folder | 716 | 1,312 | 24 | 34 |
| 1,000 | 1,626,659 | 849 | ZIP | 664 | 1,234 | 18 | 33 |
| 3,000 | 4,914,859 | 2,549 | Folder | 2,059 | 3,286 | 21 | 62 |
| 3,000 | 4,914,859 | 2,549 | ZIP | 1,836 | 3,083 | 26 | 66 |

**Environment** · 29 December 2026 · Windows 11 Home (10.0.26300) · Intel Core i7-14650HX (16 cores, 24 threads) · 23.7 GiB visible RAM · Node.js 24.22.0 · headless Microsoft Edge 159.0.4402.78, 1440 × 900, reduced motion, SwiftShader enabled.

## Why timings vary

The table shows a quieter run. Windows reported processor load of 2% at the start and 8% at the end. These are spot readings. An earlier run of the same harness started at 67% and reached the first canvas frame in 2,815 / 2,614 ms at 1,000 files and 8,092 / 7,595 ms at 3,000 files (folder / ZIP). Both runs used production bundles, ten source directories plus a root group and the same measurement endpoints. The slower run also spent more time waiting for the worker. These observations show substantial variability before rendering begins. They do not isolate CPU load as the only cause.

For a separate warm-context check, reuse a single browser context, open a fresh page per sample and discard an initial 1,000-file folder run. Three more samples per input produced 1,271 / 1,242 ms to the graph at 1,000 files. Each page still analyzed the source again.

## How to read the numbers

- **Processing** starts at the file input’s change event and ends when the worker returns the graph. It includes worker startup, reading, decompression where applicable, scanning, resolution, graph construction and message transfer.
- **Graph** starts at the same event. It ends one animation frame after observing a canvas inside the graph container. This includes processing and the first load of the explorer’s JavaScript and CSS from localhost. The file picker, directory enumeration before the event, page load and subsequent camera animation are outside this interval.
- **Search** starts when the full path `g0/module0000.ts` is entered in one input event. **Rehearsal** starts at the click after selecting the first hit. Both end one animation frame after observing the corresponding result element. Frame boundaries affect short timings. These are UI readiness estimates, not display latency measurements.

The [browser benchmark](../scripts/bench-browser.mjs) generates the same source tree as a folder and a compressed ZIP. Ten directories contain a long chain (50% of files), additional importers of the chain’s first module (25%), a separate cycle (10%) and isolated files (15%). Each file contains 16 short functions. The script checks module, import and candidate counts, including 2,249 candidates for the shared module at 3,000 files.

Each analysis starts in a fresh browser context without a cached graph. The browser process is reused and the OS file cache may be warm. The fixture is written just before the runs. Results exclude live GitHub requests and real repository variation. Larger files, denser graphs, additional groups and background load can change the timings. The [local reader](../src/ingest/local/read.ts) caps input at 3,000 source files, 256 KiB per file and 6 MiB total including resolution manifests.

## Reproduce

From the project root with Node.js 24 and Microsoft Edge installed, use a free loopback port 4291. The two optional packages go in the ignored `tmp` directory.

```sh
npm ci
npm run build
npm install --prefix tmp --no-save --no-audit --no-fund playwright-core@1.66.1 fflate@0.8.4
node scripts/bench-browser.mjs
```

Output columns are file count, input type, source bytes, processing, graph, search and rehearsal. Fixtures are temporary. No source is executed.

For a separate CPU-oriented measurement, run `npx vite-node scripts/bench-engine.ts --sizes=100,1000,3000 --runs=3`. The [engine benchmark](../scripts/bench-engine.ts) uses a different, seeded graph with multiple imports per file and times individual algorithms in Node. It excludes the browser and file I/O. On the same machine, three-run medians were as follows.

| Modules | Imports | Scan, resolve and build | Layout and universe | Rehearsal |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 173 | 13.6 ms | 9.4 ms | 3.0 ms |
| 1,000 | 1,935 | 105 ms | 245 ms | 29.8 ms |
| 3,000 | 5,870 | 265 ms | 1.91 s | 80.4 ms |

The separate engine measurements ran alongside other development workloads. The cost of layout depends on the number of groups as well as the number of modules. Pairwise relaxation does a fixed number of passes over all pairs of groups.

An earlier engine run on 3,000 modules found that group layout dominated the time to construct the map. Reusing anchors and replacing repeated map lookups in the [relaxation loop](../src/graph/layout.ts) with numeric arrays reduced the five-run median for layout and universe construction from 2.93 s to 779 ms. This historical measurement uses many more groups than the ten-directory browser fixture.
