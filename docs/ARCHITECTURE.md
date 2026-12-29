# How ChangeScope builds a map

The unit of analysis is a file. A graph records the relationships the scanners can support with evidence. The camera, selected modules and layout are separate state. That lets a browser session and a terminal command answer the same dependency question without either depending on a particular rendering.

![Browser and CLI inputs converge on a shared analysis core and diverge into presentation and export](diagrams/system.svg)

## System boundaries

| Boundary | Responsibility | Starting point |
|---|---|---|
| React application | Routing, session changes and interaction state | [Root](../src/Root.tsx), [analysis store](../src/state/analysisStore.ts), [navigation](../src/state/navigation.ts) |
| Browser inputs | Read selected files in a worker or request pinned GitHub objects | [Local runner](../src/ingest/local/run.ts), [GitHub intake](../src/ingest/ingest.ts) |
| Node CLI | Read folders or committed Git objects, enforce process limits and return exit codes | [Command dispatcher](../cli/main.mjs), [Git adapter](../cli/git.mjs) |
| Shared TypeScript | Build a graph, traverse it, compare revisions and prepare reports | [Graph builder](../src/ingest/buildGraph.ts), [CLI engine imports](../cli/engine.ts) |
| Presentation | Render an interactive map or serialize a document | [Graph view](../src/components/GraphView.tsx), [report model](../src/report/model.ts) |

Vite builds the browser application and its module worker. The [CLI build](../cli/build.mjs) bundles the shared engine separately. The browser does not need a running analysis service. Local Git access belongs to the CLI.

## From source to evidence

![Source analysis from input validation and bounded selection through scanning and resolution to a graph with coverage](diagrams/pipeline.svg)

1. **Select a bounded input.** Folder and ZIP imports normalize paths, remove a common wrapper and sort by path. Root manifests get priority within the byte budget so aliases can resolve. Stable ordering makes repeated selections predictable, though a truncated alphabetical sample can overrepresent some directories.
2. **Read data only.** The page enumerates dropped entries and sends browser `File` objects to a module worker. The worker reads, decodes, scans and builds the graph. Cancellation or timeout terminates it. This isolates the work from UI events at the cost of transferring the result back to the page. The worker is a scheduling boundary. It does not sandbox untrusted code.
3. **Resolve imports against selected files.** JS/TS and Python have separate scanners and resolvers. A relative path outside the selection cannot become a target. Imported packages can be classified as external. The graph retains unresolved references and coverage so a reviewer can distinguish missing evidence from a genuinely sparse module.
4. **Build indexes.** The [graph contract](GRAPH_SCHEMA.md) keeps stable project-relative identifiers and typed edges. [Indexes](../src/graph/graphUtils.ts) make incoming and outgoing lookups available without rescanning the edge list for each hop. Groups summarize the selection. Containment and aggregated drawing lines do not enter the import graph.

For a single GitHub survey, metadata and the default branch commit identify the pinned snapshot. A cache hit avoids tree and blob downloads. On a miss the tree provides sizes and blob IDs. Identical IDs share one request. When GitHub reports the remaining budget, the client can stop before source downloads. Late responses from a superseded session cannot replace the active graph. See [privacy and cache behavior](SECURITY.md).

## Rehearsing a change

![Reverse traversal finds candidate importers and forward paths explain why they appear](diagrams/rehearsal.svg)

Given `checkout → price → currency`, changing `currency` puts `price` one hop away and `checkout` two hops away. [Rehearsal](../src/graph/rehearsal.ts) starts a breadth-first search from all changes together. Distance means the shortest distance to **any** changed module. Adding `price` to the change moves `checkout` into the first bucket.

For each candidate, only edges leading one step closer to a change contribute to a shortest explanation. This prevents cycles from producing infinite paths. The engine counts these routes separately from the bounded set it displays. Evidence follows the original import direction. A test reached via imports and a test with a matching filename appear separately because the latter provides weaker evidence.

[Structural analysis](../src/graph/insights/index.ts) and [traversal](../src/graph/traversal.ts) expose connectivity and cycles. A strongly connected component groups mutually reachable modules. One component can contain several loops. A self-import can also form a cycle. High degree alone says nothing about code quality.

## Rendering and navigation

[Layout](../src/graph/universe.ts) computes positions, visibility and emphasis independently of React. A Graphology graph gives Sigma a rendering model. WebGL draws the interactive graph and canvas overlays supply labels and drafting marks. Focus places neighbors by role and hop distance, so visual distance is a navigation aid rather than an import metric.

[Semantic zoom](../src/graph/semanticZoom.ts) uses different thresholds for expanding and collapsing an area. This avoids switching views repeatedly near the boundary. Camera movement and clicks feed the same navigation model. If GPU picking fails, hit testing has a CPU fallback. If WebGL cannot start, the explorer offers a text list. See [visual conventions](VISUAL_DESIGN_SYSTEM.md) and [accessibility limits](LIMITATIONS.md).

## Comparing revisions and replaying history

A live [GitHub pair](../src/ingest/revisionPair.ts) selects from the union of paths under shared limits to reduce spurious changes caused by independently truncating two trees. The explorer loads the **after** graph. A removed import may appear as an overlay but cannot contribute to a rehearsal. [Guardrails](../src/graph/guardrails.ts) evaluate graph facts, including new cycles and forbidden boundary crossings. The [CLI](CLI.md) defines which findings affect its exit code.

![History frames in supplied order, showing adjacent comparisons and a gap](diagrams/history.svg)

Time Machine accepts a [validated history bundle](../src/exchange/validateHistory.ts) or an ordered sample of public GitHub refs. A missing revision keeps its place. [Evolution](../src/history/evolution.ts) compares adjacent ready frames only. An absent frame cannot create mass deletions or connect two unrelated observations.

A [reference layout](../src/history/layout.ts) uses the union of available frames for geometry alone. Each frame keeps its own edges, metrics and indexes. Conflicting IDs, changed group assignments or a union over 100 groups or 4,000 modules disable alignment. Independent layouts preserve the data but positions can move.

The [report contract](REPORT_FORMAT.md) separates portable results from UI state. A report records provenance and evidence for review. A history bundle carries the actual sequence of graphs required for playback.
