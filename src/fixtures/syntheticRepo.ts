/**
 * SYNTHETIC FIXTURE — not a real repository.
 *
 * Deterministic data for M1 UI verification. Satisfies docs/GRAPH_SCHEMA.md "M1 required
 * fixtures": >= 5 meaningful groups, one shared foundational hub (packages/shared/src/result.ts),
 * isolated leaf modules (tools/migrate.ts, tools/codegen.ts), one actual directed cycle
 * (cache -> session-store -> cache-index -> cache) and nontrivial multi-hop impact paths.
 *
 * Evidence honesty: origin is 'synthetic-fixture' and line numbers are intentionally omitted
 * (never fabricated). Direction: source -> target means source imports target.
 */

import type { DependencyEdge, RepositoryGraph } from '../graph/types'

const EVIDENCE_ORIGIN = 'synthetic-fixture'

/** `a` imports `b`. Edge ids are stable strings derived from the pair + relation. */
function edge(source: string, target: string, relationType: DependencyEdge['relationType'] = 'import'): DependencyEdge {
  return {
    id: `e:${source}->${target}(${relationType})`,
    source,
    target,
    relationType,
    evidence: [{ file: source, origin: EVIDENCE_ORIGIN }],
  }
}

export const SYNTHETIC_GRAPH: RepositoryGraph = {
  schemaVersion: '0.1',
  repository: {
    source: 'synthetic',
    identity: 'aurora/synthetic-monorepo',
    revision: 'synthetic-001',
    // Fixed timestamp keeps the whole fixture byte-deterministic for tests and screenshots.
    analyzedAt: '2026-10-25T00:00:00.000Z',
    languages: ['typescript'],
  },
  groups: [
    {
      id: 'g:apps/web',
      label: 'apps / web',
      parentId: null,
      nodeIds: [
        'apps/web/src/main.tsx',
        'apps/web/src/app.tsx',
        'apps/web/src/routes.tsx',
        'apps/web/src/components/cart-panel.tsx',
        'apps/web/src/components/checkout.tsx',
        'apps/web/src/lib/api-client.ts',
      ],
      method: 'directory',
      note: 'Directory grouping: apps/web/src/** — synthetic storefront entry, routes and API access.',
    },
    {
      id: 'g:apps/api',
      label: 'apps / api',
      parentId: null,
      nodeIds: [
        'apps/api/src/server.ts',
        'apps/api/src/router.ts',
        'apps/api/src/handlers/orders.ts',
        'apps/api/src/handlers/cart.ts',
        'apps/api/src/middleware/auth.ts',
      ],
      method: 'directory',
      note: 'Directory grouping: apps/api/src/** — synthetic HTTP server, routes and handlers.',
    },
    {
      id: 'g:packages/core',
      label: 'packages / core',
      parentId: null,
      nodeIds: [
        'packages/core/src/index.ts',
        'packages/core/src/cart.ts',
        'packages/core/src/pricing.ts',
        'packages/core/src/inventory.ts',
      ],
      method: 'directory',
      note: 'Directory grouping: packages/core/src/** — domain logic with a public barrel export.',
    },
    {
      id: 'g:packages/shared',
      label: 'packages / shared',
      parentId: null,
      nodeIds: [
        'packages/shared/src/result.ts',
        'packages/shared/src/logger.ts',
        'packages/shared/src/validation.ts',
        'packages/shared/src/config.ts',
      ],
      method: 'directory',
      note: 'Directory grouping: packages/shared/src/** — foundational modules; import nothing else.',
    },
    {
      id: 'g:packages/data',
      label: 'packages / data',
      parentId: null,
      nodeIds: [
        'packages/data/src/db.ts',
        'packages/data/src/repositories/orders-repo.ts',
        'packages/data/src/repositories/cart-repo.ts',
        'packages/data/src/cache/cache.ts',
        'packages/data/src/cache/session-store.ts',
        'packages/data/src/cache/cache-index.ts',
      ],
      method: 'directory',
      note: 'Directory grouping: packages/data/src/** — persistence plus a deliberately cyclic cache layer.',
    },
    {
      id: 'g:tools',
      label: 'tools',
      parentId: null,
      nodeIds: ['tools/migrate.ts', 'tools/codegen.ts', 'tools/seed.ts'],
      method: 'directory',
      note: 'Directory grouping: tools/** — standalone scripts; two are fully isolated leaves.',
    },
  ],
  nodes: [
    // apps / web
    { id: 'apps/web/src/main.tsx', path: 'apps/web/src/main.tsx', language: 'typescript', groupId: 'g:apps/web', kind: 'entrypoint' },
    { id: 'apps/web/src/app.tsx', path: 'apps/web/src/app.tsx', language: 'typescript', groupId: 'g:apps/web', kind: 'module' },
    { id: 'apps/web/src/routes.tsx', path: 'apps/web/src/routes.tsx', language: 'typescript', groupId: 'g:apps/web', kind: 'module' },
    { id: 'apps/web/src/components/cart-panel.tsx', path: 'apps/web/src/components/cart-panel.tsx', language: 'typescript', groupId: 'g:apps/web', kind: 'module' },
    { id: 'apps/web/src/components/checkout.tsx', path: 'apps/web/src/components/checkout.tsx', language: 'typescript', groupId: 'g:apps/web', kind: 'module' },
    { id: 'apps/web/src/lib/api-client.ts', path: 'apps/web/src/lib/api-client.ts', language: 'typescript', groupId: 'g:apps/web', kind: 'module' },
    // apps / api
    { id: 'apps/api/src/server.ts', path: 'apps/api/src/server.ts', language: 'typescript', groupId: 'g:apps/api', kind: 'entrypoint' },
    { id: 'apps/api/src/router.ts', path: 'apps/api/src/router.ts', language: 'typescript', groupId: 'g:apps/api', kind: 'module' },
    { id: 'apps/api/src/handlers/orders.ts', path: 'apps/api/src/handlers/orders.ts', language: 'typescript', groupId: 'g:apps/api', kind: 'module' },
    { id: 'apps/api/src/handlers/cart.ts', path: 'apps/api/src/handlers/cart.ts', language: 'typescript', groupId: 'g:apps/api', kind: 'module' },
    { id: 'apps/api/src/middleware/auth.ts', path: 'apps/api/src/middleware/auth.ts', language: 'typescript', groupId: 'g:apps/api', kind: 'module' },
    // packages / core
    { id: 'packages/core/src/index.ts', path: 'packages/core/src/index.ts', language: 'typescript', groupId: 'g:packages/core', kind: 'module' },
    { id: 'packages/core/src/cart.ts', path: 'packages/core/src/cart.ts', language: 'typescript', groupId: 'g:packages/core', kind: 'module' },
    { id: 'packages/core/src/pricing.ts', path: 'packages/core/src/pricing.ts', language: 'typescript', groupId: 'g:packages/core', kind: 'module' },
    { id: 'packages/core/src/inventory.ts', path: 'packages/core/src/inventory.ts', language: 'typescript', groupId: 'g:packages/core', kind: 'module' },
    // packages / shared (foundational — no outgoing imports by design)
    { id: 'packages/shared/src/result.ts', path: 'packages/shared/src/result.ts', language: 'typescript', groupId: 'g:packages/shared', kind: 'module' },
    { id: 'packages/shared/src/logger.ts', path: 'packages/shared/src/logger.ts', language: 'typescript', groupId: 'g:packages/shared', kind: 'module' },
    { id: 'packages/shared/src/validation.ts', path: 'packages/shared/src/validation.ts', language: 'typescript', groupId: 'g:packages/shared', kind: 'module' },
    { id: 'packages/shared/src/config.ts', path: 'packages/shared/src/config.ts', language: 'typescript', groupId: 'g:packages/shared', kind: 'module' },
    // packages / data
    { id: 'packages/data/src/db.ts', path: 'packages/data/src/db.ts', language: 'typescript', groupId: 'g:packages/data', kind: 'module' },
    { id: 'packages/data/src/repositories/orders-repo.ts', path: 'packages/data/src/repositories/orders-repo.ts', language: 'typescript', groupId: 'g:packages/data', kind: 'module' },
    { id: 'packages/data/src/repositories/cart-repo.ts', path: 'packages/data/src/repositories/cart-repo.ts', language: 'typescript', groupId: 'g:packages/data', kind: 'module' },
    { id: 'packages/data/src/cache/cache.ts', path: 'packages/data/src/cache/cache.ts', language: 'typescript', groupId: 'g:packages/data', kind: 'module' },
    { id: 'packages/data/src/cache/session-store.ts', path: 'packages/data/src/cache/session-store.ts', language: 'typescript', groupId: 'g:packages/data', kind: 'module' },
    { id: 'packages/data/src/cache/cache-index.ts', path: 'packages/data/src/cache/cache-index.ts', language: 'typescript', groupId: 'g:packages/data', kind: 'module' },
    // tools (migrate + codegen are isolated leaves; seed touches the data layer)
    { id: 'tools/migrate.ts', path: 'tools/migrate.ts', language: 'typescript', groupId: 'g:tools', kind: 'script' },
    { id: 'tools/codegen.ts', path: 'tools/codegen.ts', language: 'typescript', groupId: 'g:tools', kind: 'script' },
    { id: 'tools/seed.ts', path: 'tools/seed.ts', language: 'typescript', groupId: 'g:tools', kind: 'script' },
  ],
  edges: [
    // web internals
    edge('apps/web/src/main.tsx', 'apps/web/src/app.tsx'),
    edge('apps/web/src/app.tsx', 'apps/web/src/routes.tsx'),
    edge('apps/web/src/routes.tsx', 'apps/web/src/components/cart-panel.tsx'),
    edge('apps/web/src/routes.tsx', 'apps/web/src/components/checkout.tsx'),
    edge('apps/web/src/components/cart-panel.tsx', 'apps/web/src/lib/api-client.ts'),
    edge('apps/web/src/components/checkout.tsx', 'apps/web/src/lib/api-client.ts'),
    // web -> core (through the barrel) and shared
    edge('apps/web/src/components/cart-panel.tsx', 'packages/core/src/index.ts'),
    edge('apps/web/src/components/checkout.tsx', 'packages/core/src/index.ts'),
    edge('apps/web/src/components/checkout.tsx', 'packages/shared/src/validation.ts'),
    edge('apps/web/src/lib/api-client.ts', 'packages/shared/src/result.ts'),
    edge('apps/web/src/lib/api-client.ts', 'packages/shared/src/logger.ts'),
    // api internals
    edge('apps/api/src/server.ts', 'apps/api/src/router.ts'),
    edge('apps/api/src/server.ts', 'packages/shared/src/config.ts'),
    edge('apps/api/src/server.ts', 'packages/shared/src/logger.ts'),
    edge('apps/api/src/router.ts', 'apps/api/src/handlers/orders.ts'),
    edge('apps/api/src/router.ts', 'apps/api/src/handlers/cart.ts'),
    edge('apps/api/src/router.ts', 'apps/api/src/middleware/auth.ts'),
    edge('apps/api/src/middleware/auth.ts', 'packages/shared/src/config.ts'),
    edge('apps/api/src/handlers/orders.ts', 'packages/shared/src/result.ts'),
    edge('apps/api/src/handlers/cart.ts', 'packages/shared/src/result.ts'),
    // api -> data
    edge('apps/api/src/handlers/orders.ts', 'packages/data/src/repositories/orders-repo.ts'),
    edge('apps/api/src/handlers/cart.ts', 'packages/data/src/repositories/cart-repo.ts'),
    // core barrel + domain
    edge('packages/core/src/index.ts', 'packages/core/src/cart.ts', 're-export'),
    edge('packages/core/src/index.ts', 'packages/core/src/pricing.ts', 're-export'),
    edge('packages/core/src/index.ts', 'packages/core/src/inventory.ts', 're-export'),
    edge('packages/core/src/cart.ts', 'packages/core/src/inventory.ts'),
    edge('packages/core/src/cart.ts', 'packages/shared/src/result.ts'),
    edge('packages/core/src/pricing.ts', 'packages/shared/src/result.ts'),
    edge('packages/core/src/pricing.ts', 'packages/shared/src/config.ts'),
    edge('packages/core/src/inventory.ts', 'packages/shared/src/result.ts'),
    // data layer
    edge('packages/data/src/repositories/orders-repo.ts', 'packages/data/src/db.ts'),
    edge('packages/data/src/repositories/cart-repo.ts', 'packages/data/src/db.ts'),
    edge('packages/data/src/repositories/orders-repo.ts', 'packages/data/src/cache/cache.ts'),
    edge('packages/data/src/repositories/cart-repo.ts', 'packages/data/src/cache/cache.ts'),
    edge('packages/data/src/db.ts', 'packages/shared/src/logger.ts'),
    edge('packages/data/src/db.ts', 'packages/shared/src/config.ts'),
    // the deliberate directed cycle: cache -> session-store -> cache-index -> cache
    edge('packages/data/src/cache/cache.ts', 'packages/data/src/cache/session-store.ts'),
    edge('packages/data/src/cache/session-store.ts', 'packages/data/src/cache/cache-index.ts'),
    edge('packages/data/src/cache/cache-index.ts', 'packages/data/src/cache/cache.ts'),
    edge('packages/data/src/cache/cache-index.ts', 'packages/shared/src/result.ts'),
    // tools
    edge('tools/seed.ts', 'packages/data/src/db.ts'),
  ],
  unresolved: [
    {
      file: 'apps/web/src/lib/api-client.ts',
      specifier: 'legacy/http-utils',
      reason:
        'Bare specifier with no matching package in this synthetic fixture; deliberately recorded to exercise honest unresolved-relation display.',
      evidence: [{ file: 'apps/web/src/lib/api-client.ts', origin: EVIDENCE_ORIGIN }],
    },
  ],
  coverage: {
    supportedFiles: 28,
    skippedFiles: 0,
    notes: ['Synthetic fixture generated for M1 UI verification; no real repository parsing was performed.'],
  },
}
