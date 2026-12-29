# Contributing to ChangeScope

Use Node.js 24 with npm and a recent Git with `--no-lazy-fetch` support. Run `npm ci` and `npm run dev` from the project root. See [setup](docs/GETTING_STARTED.md) and the [architecture guide](docs/ARCHITECTURE.md).

## Reproduce the problem

Use a small synthetic folder or the built-in demo where possible. Record the input type, browser or CLI version, operating system, steps, expected behavior and observed result. Include coverage when it explains a discrepancy. Keep credentials, source from private repositories, identifying paths and unsanitized exports out of public issues. Avoid posting sensitive vulnerability details in public.

## Make a focused change

- Keep scanners and resolvers in [ingest](src/ingest), graph algorithms in [graph](src/graph) and display behavior in [components](src/components). Preserve shared behavior across the browser and [CLI](cli).
- An edge **A → B** means A imports B. Traverse incoming edges for change candidates. Show evidence in the original import direction.
- Place suite files directly in [src/tests](src/tests) using `*.test.ts` or `*.test.mjs`. Keep fixture data in a subdirectory. The discovery check lists files without importing them and compares them with the intended suite. Keep analyzed repositories out of the test directory. Use intercepted GitHub responses. Never execute analyzed source or add network calls to local analysis.
- Check [privacy boundaries](docs/SECURITY.md) when changing paths, storage or reports. Document new limits. For UI work, verify keyboard navigation, a narrow viewport and reduced motion.

## Before review

```sh
npm run typecheck
npm run lint
node scripts/check-test-discovery.mjs
npm test
npm run build
npm run build:cli
npm run test:cli
```

Run `npm run preview` for browser changes. Describe verification, any skipped checks and remaining limitations. Include sanitized captures for visual changes.
