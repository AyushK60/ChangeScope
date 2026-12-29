# From a shared file to a review list

[Run locally](GETTING_STARTED.md) · [Watch the recorded workflow](images/walkthrough.gif) · [Interpret the results](LIMITATIONS.md)

**Parcel** is a synthetic project created for this walkthrough. Its six local Git commits model a shipping application. The folder examples use the final revision. The ZIP and playback examples show the previous revision, where a pricing loop still exists. The public API examples use simulated responses. No public repository is required.

## 1. Choose a source

![Landing page with import controls, architecture illustration and comparison form](images/landing.webp)

Choose a folder, open a ZIP or drop either onto **On this device**. Expand **Exclusions and limits** to skip specific paths. For a public GitHub repository, enter `owner/repo` or its URL and select **Survey**. **Check quota** checks the available API budget.

![Repository field, quota check and local alternatives](images/intake.webp)

If a request is throttled, wait for the countdown or use a local ZIP. The screenshot below uses an intercepted rate-limit response.

![Simulated retry countdown and local ZIP recovery button](images/rate-limit.webp)

## 2. Find the shared module

To follow the same steps without Parcel, choose **Explore the demo** and substitute `packages/shared/src/result.ts` for `shared/money.ts`. Expect different counts. The built-in synthetic map looks like this.

![Demo map of application and package areas](images/architecture-overview.webp)

Select an area or zoom in to reveal its files. **Fit** brings the graph back into view. Use **Esc** to step back. Here the rates area contains the quote, tax, discount and zone modules.

![Rates area and its neighboring files](images/expanded-group.webp)

Press `/`, enter `money.ts` and choose the matching file. It uses one module and seven files import it. Switch to **2-hop** to see a wider neighborhood. **Details** provides the corresponding names and evidence.

![Money in focus, with seven incoming connections and one outgoing connection](images/module-focus.webp)

<details>
<summary>Explore a second hop, inspect both directions and see ChangeScope analyzing itself</summary>

![Two-hop neighborhood around money](images/two-hops.webp)

![Uses and Relied on by lists for money](images/dependencies.webp)

Selecting ChangeScope’s own `src` folder, including tests, produced 179 parts and 541 connections in this checkout.

![Real local survey of ChangeScope source](images/changescope-source.webp)

</details>

## 3. Rehearse the edit

Select **Rehearse**. The graph highlights the hypothetical change. Review direct candidates before following longer paths. No source is modified.

![Money highlighted and 17 candidate dependents counted](images/change-rehearsal.webp)

Open **Details** and expand the dashboard’s evidence. It imports both cart and summary, each of which imports money. Check the recorded source lines before deciding how to test the change.

![Two shortest import paths with filenames, line numbers and scanner evidence](images/dependency-evidence.webp)

<details>
<summary>Review the seven direct importers, related tests and a second changed file</summary>

![Direct candidates grouped by shortest distance](images/candidates.webp)

The test list separates paths through imports from weaker filename matches. ChangeScope does not run the tests.

![Tests connected to money through imports](images/verification.webp)

Add `auth/token.ts` in the rehearsal search field. The combined result contains 20 distinct candidates, eight of them direct. Distances are measured from the nearest change.

![Money and token selected for a combined rehearsal](images/multiple-changes.webp)

</details>

## 4. Check structure and coverage

In **Details**, expand **Structural insights** to see direct counts, modules with no known importers and connections between directories. In the earlier ZIP, discounts import quotes, quotes import zones and zones import discounts.

![Pricing cycle with evidence for each import in the loop](images/cycle.webp)

<details>
<summary>Inspect rankings, directory crossings and ZIP coverage</summary>

![Leading direct importers and dependencies in the ZIP](images/structural-insights.webp)

![Cross-directory import counts and example paths](images/cross-directory.webp)

Open **Coverage** to check source, analyzed files, skips and unresolved references. Counts describe the selected input only.

![Local ZIP coverage with 26 analyzed TypeScript files and 36 imports](images/coverage.webp)

</details>

## 5. Compare pinned revisions

Use **Compare two revisions** with a public repository and two refs, or run a [local Git comparison](CLI.md). Here simulated GitHub responses serve the fourth and fifth Parcel trees under example refs. The app pins both inputs and reports two additions, one removal and two modified modules.

![Simulated comparison with seven imports added and two removed](images/revision-comparison.webp)

Inspect the failed cycle check. A boundary rule can also flag imports from one path or area into another. Check coverage on both sides before treating a difference as a code change.

![New cycle guardrail and the imports that introduced it](images/guardrails.webp)

## 6. Follow the change through time

Open **Time Machine** and select a [CLI history bundle](CLI.md) or enter ordered public GitHub revisions. Play, pause, step or move the slider. For a small example with a deliberate gap, open the [included history fixture](../scripts/m14-demo.history.json).

![Parcel timeline paused on revision five](images/time-machine.webp)

**Evolution** shows six local snapshots. The cycle appears in the fifth and disappears in the sixth. **Export summary** writes JSON containing metrics and adjacent changes. Keep the original history file for playback.

![Evolution table showing file growth, import counts and the temporary cycle](images/evolution.webp)

## 7. Share evidence

Choose **Export** in the rehearsal, comparison or coverage panel. Use HTML for a readable handoff, JSON for structured results or CSV for a table. Review paths and import strings before sharing. See [report fields](REPORT_FORMAT.md).

![Export options including JSON, CSV, HTML and print](images/export.webp)

<details>
<summary>Open the downloaded HTML and inspect the equivalent CLI result</summary>

![Standalone HTML rehearsal report with source and coverage details](images/report-preview.webp)

The terminal view reproduces actual CLI output for the same folder, with the command path shortened for display. Use the [runnable CLI examples](CLI.md) for this checkout.

![CLI output listing 17 candidates by hop distance](images/cli.webp)

</details>

## On a phone

Use search and the toolbar to focus and rehearse a file. Scroll the action row if needed. The captures use a 430 × 932 browser viewport. The graph is the built-in demo. Rehearsal and history use Parcel.

| Landing | Graph |
| --- | --- |
| [![Mobile intake](images/mobile-landing.webp)](images/mobile-landing.webp) | [![Mobile demo graph](images/mobile-graph.webp)](images/mobile-graph.webp) |

| Rehearsal | History |
| --- | --- |
| [![Mobile rehearsal counts](images/mobile-rehearsal.webp)](images/mobile-rehearsal.webp) | [![Mobile timeline](images/mobile-history.webp)](images/mobile-history.webp) |
