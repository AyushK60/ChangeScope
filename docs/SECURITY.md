# Security and privacy

ChangeScope reads repositories as data. The scanners do not import modules, evaluate configuration code, install project dependencies or run tests in the repository being analyzed. Dependency structure cannot establish whether a project is safe.

![Data flow for local browser analysis, public GitHub requests, Git access and exports](diagrams/privacy.svg)

## What leaves the device?

| Action | Network and storage |
|---|---|
| Open the demo, select a folder, drop a directory or read a ZIP | Once the app has loaded, these actions need no remote analysis service. Local source and graphs stay in browser memory unless you export a result. |
| Check quota or inspect a public GitHub repository | The browser contacts `api.github.com` directly. GitHub receives request metadata and the relevant repository, ref or object ID. The quota check requests `/rate_limit`. |
| Reopen a recent snapshot | The browser reads graph data from local storage. A cached pair can also restore a comparison without a network call. Automatic comparison reuse excludes known download failures and incomplete configuration. |
| Import a history bundle | The browser reads a local JSON file and validates its frames. Direct GitHub history is a separate operation that requests public revisions. |
| Use the CLI | The installed tool reads disk files or local Git objects. It writes to stdout or a file you specify. Building the tool may require npm registry access. |

### Credentials and caching

Use only public repositories. The optional token on the landing page can authorize quota checks, a survey or a comparison launched there. For authenticated network runs, ChangeScope checks public repository metadata before reading source. This adds one metadata request to an authenticated comparison. Use a token with minimal access and clear old snapshots on shared devices. The [API client](../src/ingest/github.ts) sends the token as a bearer header, omits browser credentials, rejects redirects and requests no HTTP cache. The application keeps the input in memory and does not deliberately write the token to URLs, graph snapshots or exports. The [history client](../src/history/github.ts) uses unauthenticated requests and a separate in-memory frame cache.

Treat the running page, browser extensions and developer tools as part of the trust boundary. Prefer a trusted local build and leave the token field empty when possible. If the budget runs out, wait for reset, reopen a cached graph or supply a local ZIP. The countdown does not continually poll GitHub.

[GitHub snapshots](../src/ingest/cache.ts) can persist under `changescope:` keys in local storage. They contain repository identity, revision, paths, import evidence, coverage and notes. They omit source file bodies. Comparison ref mappings and boundary rules may also persist. **A cached branch name can still point to an earlier revision.** Check the pinned IDs or supply full commit IDs. Storage refusal can prevent caching without preventing analysis. To remove persisted data, clear site data for the origin, which also removes saved rules and settings. Close the page to discard session state.

## Local intake

Choose a directory you intend to expose to the page. Browser file APIs do not reliably supply filesystem link metadata. The app reads the selected entries, never follows paths on the host itself and does not extract archives to disk. [Selection filters](../src/ingest/local/read.ts) skip common credential names, VCS directories, dependencies and generated output. They cannot discover secrets embedded in ordinary source. Exclusions apply after path validation.

The [ZIP reader](../src/ingest/local/archive.ts) accepts single-disk ZIP32 archives with known sizes, stored or raw DEFLATE content, ASCII or flagged UTF-8 names and a restricted metadata set. It rejects encryption, ZIP64, data descriptors, declared links, inconsistent headers, overlapping records, ambiguous paths, duplicate normalized names and nested archive extensions. A worker checks each selected payload's output size and CRC. Unselected payloads are never inflated or integrity-checked. See [resource limits](LIMITATIONS.md#resource-limits).

For [CLI use](CLI.md), trust the tooling checkout, Git executable and local Git metadata. Keep the subject stationary. The CLI avoids switching revisions and reads raw committed blobs. Resource limits do not isolate a compromised executable.

## Exports and sharing

Treat downloaded files and screenshots as potentially sensitive. A report can reveal private paths, package names, unresolved specifiers, boundary rules and commit IDs. A history bundle can reveal an entire series of graphs. Review them before sharing. Never attach tokens, private repositories or unsanitized diagnostics to an issue.

- [HTML](../src/report/html.ts) escapes data and uses a self-contained stylesheet. It has no executable scripts or external assets.
- [CSV](../src/report/csv.ts) quotes fields and prefixes cells beginning with `=`, `+`, `-`, `@`, tab or carriage return with an apostrophe. Review untrusted data before opening it in a spreadsheet.
- [JSON](../src/report/json.ts) preserves field values as data. Validate imported histories and keep untrusted text out of executable contexts.

## Browser protections and tests

The [built page](../index.html) uses a no-referrer policy and a Content Security Policy that restricts scripts to the same origin and connections to the same origin and GitHub API. Inline styles support positioning. [Vite](../vite.config.ts) strips the policy during development for hot reload. Use the production preview when checking the shipped policy. A hosting environment would need to supply response headers such as `frame-ancestors` in an HTTP CSP.

Regression coverage includes the [browser API scan](../src/tests/security-scan.test.ts), [credential handling](../src/tests/token-handling.test.ts), [malformed responses](../src/tests/negative-github.test.ts), [storage validation](../src/tests/negative-json.test.ts), [local archive handling](../src/tests/local-m9.test.mjs) and [export escaping](../src/tests/reportSerializers.test.ts). These checks cannot protect against a compromised browser, extension or build environment.
