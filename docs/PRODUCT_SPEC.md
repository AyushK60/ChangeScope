# ChangeScope product specification v0.1

## One-sentence concept
Explore a repository's static module architecture through a premium, semantic-zoom graph; inspect explainable dependency paths; visually rehearse the potential structural effects of a proposed change.

## User journeys

1. Paste a supported public GitHub repository URL (M2+), analyze a pinned revision, inspect parser coverage.
2. See a meaningful overview, enter a cluster, hover/click a file, inspect exact imports and dependents.
3. Search/select a file and rehearse a hypothetical change: reverse-trace impacted dependents with path/evidence.
4. Compare pre/post commit dependency graphs (M6) and export evidence-backed reports (M8).

## Product differentiator
Visual, evidence-backed *Change Rehearsal* combining spatial navigation, directional paths, accessible explanations and honest coverage gaps. Not a claim to invent dependency graphs or predictive bug detection.

## Fixed MVP constraints
- Support `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, and `.py` in stages stated in engineering gates; real support depends on resolver semantics.
- Local-first; browser front end talking to local service in later milestones.
- M1 uses visibly labeled **synthetic** graph data; backend/GitHub features are NOT M1 scope.
- No external inference, vulnerability scanner, private repo auth, execution of imported code, arbitrary refactoring, more languages, or enterprise features.
- Never label structural impact as certain failure; show limitations.

## Definition of done (release level)
Reproducible Git-clone + local setup; real tested JS/TS/Python module import graph; navigable graph and paths; change rehearsal; actual before/after snapshots; local evidence reports; meaningful unit/integration/browser tests; responsive/a11y checks; honest unsupported cases and limits; Git-ready demo without secrets or fake metrics.
