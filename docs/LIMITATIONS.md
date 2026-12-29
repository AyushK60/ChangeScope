# Reading the results

A visible edge means a scanner found an import that resolved to a selected file. A missing edge has several possible explanations. Check **Coverage**, the revision and the evidence before using a result in review.

## Language coverage

- **JavaScript and TypeScript** — `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`. The [scanner](../src/ingest/jsImports.ts) recognizes import statements, type imports, re-exports and supported literal `require` and dynamic import calls. The [resolver](../src/ingest/resolver.ts) checks relative paths, extension and index candidates, selected root TypeScript aliases and package self-imports. Custom loaders, computed names, workspace configuration and unusual syntax can lead to missed or misleading matches.
- **Python** — `.py` only. The [resolver](../src/ingest/pyResolver.ts) handles package initializers, relative imports and inferred source roots. Star imports stop at the module. Conditional imports can appear even when a branch would never run. Computed module names, runtime changes to `sys.path` and some namespace layouts remain ambiguous. See [Python semantics](GRAPH_SCHEMA.md#python-import-graph).
- **Mixed projects** — Each resolver works within its own language family. RPC, subprocesses, templates, dependency injection, generated bindings and data flow between services can connect files without any import path. External packages do not expand into a transitive package graph.

## Resource limits

| Input | Default bounds | Interpretation |
|---|---|---|
| [Local browser selection](../src/ingest/local/read.ts) | 3,000 source files, 256 KiB per file, 6 MiB aggregate, 25,000 scanned import records | Root manifests share the byte allowance. The [worker](../src/ingest/local/run.ts) has a 30-second timer. A skip can leave a useful partial result. A timeout or import overflow can stop the run. |
| [Folder or ZIP](../src/ingest/local/paths.ts) | 12,000 entries, ZIP up to 16 MiB | Enumeration precedes source exclusions. Drop traversal also counts directories. Narrow the selected root if enumeration fails. |
| [GitHub survey](../src/ingest/ingest.ts) | 160 source files, 256 KiB per source, 6 MiB code budget | A truncated tree or excessive aggregate size can stop intake **before** the file count cut. A [live pair](../src/ingest/revisionPair.ts) shares the path limit across both sides and counts distinct eligible blobs for the size check. |
| [History file](../src/exchange/history.ts) | 20 frames, 32 MiB | A frame can be missing even if other snapshots loaded. Direct [GitHub history](../src/history/github.ts) accepts at most six distinct refs per request. |
| [Change Rehearsal](../src/graph/rehearsal.ts) | By default, 12 shortest paths per candidate and eight hops per displayed path | Candidates beyond that depth can still appear. The counter saturates at 100,000 shortest paths per candidate. At that ceiling treat totals and omitted counts as lower bounds. |

The [CLI guide](CLI.md) covers additional Git and process limits. The [security guide](SECURITY.md) lists supported ZIP variants and recovery options for GitHub request limits.

## Interpreting a comparison

1. Check both snapshots. A path excluded on one side can look like a removal. Local Git and independent history frames select files separately.
2. Read a moved file as a possible deletion and addition. Content changes require comparable Git blob IDs. An evidence line moving alone does not change an edge.
3. Compare membership when reviewing cycles. A growing or split component can appear as both a broken and an introduced cycle. The new-cycle guardrail checks components with at least two modules. Structural insights also include self-imports.
4. Confirm sample order. Time Machine does not infer ancestry or fill gaps. A branch may have diverged or moved since a comparison was cached.

Test names are hints. An import chain to a test cannot establish which lines it exercises. A candidate list cannot predict runtime breakage.

## Browser and accessibility

Use a current desktop browser with WebGL and module workers. Directory selection and directory drop depend on browser and platform APIs. Compressed ZIPs require raw DEFLATE support through `DecompressionStream`. Direct GitHub history also uses `AbortSignal.any` and `AbortSignal.timeout`. Blocked browser storage can disable persistence.

The map's spatial arrangement is visual. Screen readers cannot convey positions or cluster shapes from its canvas. Use search, module lists, inspector text, cycle evidence and reports to review relationships. Reduced motion is supported, but a smaller display can still make dense maps hard to read. If WebGL fails, use the module list in the explorer or a [CLI report](CLI.md).
