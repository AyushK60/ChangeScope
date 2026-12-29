# M14.5 · Local integration and history compatibility

**PASS** on integration/m13-m15. M13 eb83be631253cf5ac398242a2448d7a451afe181 and M14 ed3ba17b5c5b2fa2f5fe3232109ed3b780108bd5 shared 4bd5af373c07dfd9086e5692dbbd02c4b9cbb5e3. The local merge f32fa20 retained both histories. Fix fdc9ad3 added the shared validator. M15 added automated production playback of the CLI test outputs.

## Reproduction and resolution

The original audit reproduced two valid-looking CLI outputs that the browser rejected wholesale. One contained 516 groups in a 517-module graph. One contained 4,100 evidence entries on a single import edge. Both were well under 32 MiB.

The v1 wire format is unchanged. The browser and CLI now import the same graph, provenance, hierarchy, evidence and metadata checks from src/exchange/validateHistory.ts. The CLI checks the serialized representation so omitted optional fields match browser behavior. An excessive list generates a missing frame with reason limit, a revision-specific stderr diagnostic and exit 3. A malformed or incompatible snapshot still fails closed. Browser validation remains mandatory for any imported JSON.

| Test | Observed |
|---|---|
| Original wide Git repository, last four commits | 3 ready, 1 limit, exit 3 |
| Original repeated-import repository | 1 limit, exit 3 |
| 4,096 and 4,097 evidence entries | Ready then limit |
| 512 and 513 groups including root | Ready then limit |
| Next ordinary commit | Ready, exact ID and order preserved |
| Browser recovery | A gap shows no stale map or inferred diff across it |
| Byte boundary | 32 MiB valid JSON with whitespace opens, one extra byte refused |

The first boundary fixture miscounted the always-present root group. The corrected test asserts the exact serialized group and evidence lengths. No product limits or existing expectations were relaxed.

## Repeat

Build the production app and CLI. Run npm.cmd run test:cli for the Git fixture suite or node scripts/m14-test.mjs --browser for the same suite plus the production test with the locally provisioned browser tools. See [M15 verification](M15_ACCEPTANCE_REPORT.md). The fixture roots are temporary. No analyzed source is executed.
