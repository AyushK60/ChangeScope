/**
 * M6 guardrail tests. Fixtures are hand-built and every expectation was
 * written from the rule text BEFORE the engine was run.
 */

import { describe, expect, it } from 'vitest'
import { diffGraphs } from '../graph/diff'
import {
  ASSUMPTIONS_AND_LIMITS,
  countStatuses,
  evaluateGuardrails,
  GuardrailRuleError,
  MAX_RULESET_JSON_BYTES,
  parseRuleSetJson,
  serializeRuleSet,
  validateRuleSet,
  type GuardrailResult,
} from '../graph/guardrails'
import type { DependencyEdge, ModuleKind, ModuleNode, RelationType, RepositoryGraph, UnresolvedRelation } from '../graph/types'

interface NodeSpec { id: string; group?: string; kind?: ModuleKind }
interface EdgeSpec { from: string; to: string; type?: RelationType; line?: number }

function makeGraph(opts: { nodes: NodeSpec[]; edges?: EdgeSpec[]; unresolved?: UnresolvedRelation[]; revision?: string }): RepositoryGraph {
  const nodes: ModuleNode[] = opts.nodes.map((n) => ({
    id: n.id, path: n.id, language: 'typescript', groupId: n.group ?? 'src', kind: n.kind ?? 'module',
  }))
  const edges: DependencyEdge[] = (opts.edges ?? []).map((e) => {
    const relationType = e.type ?? 'import'
    return {
      id: `dep:${e.from}=>${e.to}:${relationType}`,
      source: e.from,
      target: e.to,
      relationType,
      evidence: [{ file: e.from, line: e.line ?? 1, origin: 'test-fixture' }],
    }
  })
  const groupIds = [...new Set(nodes.map((n) => n.groupId))].sort()
  return {
    schemaVersion: '0.1',
    repository: { source: 'synthetic', identity: 'octo/demo', revision: opts.revision ?? null, analyzedAt: '2026-01-01T00:00:00Z', languages: ['typescript'] },
    nodes,
    edges,
    groups: groupIds.map((id) => ({ id, label: id, parentId: null, method: 'directory' as const, nodeIds: nodes.filter((n) => n.groupId === id).map((n) => n.id) })),
    unresolved: opts.unresolved ?? [],
    coverage: { supportedFiles: nodes.length, skippedFiles: 0, notes: [] },
  }
}

const find = (results: GuardrailResult[], ruleId: string): GuardrailResult => {
  const hit = results.find((r) => r.ruleId === ruleId)
  if (!hit) throw new Error(`missing ${ruleId}`)
  return hit
}

function run(before: RepositoryGraph, after: RepositoryGraph, rules?: Parameters<typeof evaluateGuardrails>[2]) {
  return evaluateGuardrails(diffGraphs(before, after), after, rules)
}

describe('no-new-cycles', () => {
  it('FAILs when the change creates a two-module loop, naming members and the introducing edge', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A', line: 7 }] })
    const r = find(run(before, after), 'no-new-cycles')
    expect(r.status).toBe('fail')
    expect(r.evidence).toEqual([{ source: 'B', target: 'A', file: 'B', line: 7, relationType: 'import', origin: 'test-fixture', change: 'introduced' }])
    expect(r.notes).toContain('introduced cycle: A → B')
  })

  it('PASSes when no cycle exists in either revision', () => {
    const g = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }] })
    const r = find(run(g, g), 'no-new-cycles')
    expect(r.status).toBe('pass')
    expect(r.evidence).toEqual([])
  })

  it('PASSes with a note when the cycle already existed and is unchanged', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] })
    const r = find(run(before, after), 'no-new-cycles')
    expect(r.status).toBe('pass')
    expect(r.notes).toContain('pre-existing cycle unchanged: A → B')
  })

  it('does not fail on a self-import, because the rule is defined for components of size two or more', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }], edges: [{ from: 'A', to: 'A' }] })
    expect(find(run(before, after), 'no-new-cycles').status).toBe('pass')
  })
})

describe('production-must-not-import-test', () => {
  it('FAILs on a production-to-test edge introduced by the change, labelled introduced', () => {
    const before = makeGraph({ nodes: [{ id: 'app' }, { id: 'util.test', kind: 'test' }] })
    const after = makeGraph({ nodes: [{ id: 'app' }, { id: 'util.test', kind: 'test' }], edges: [{ from: 'app', to: 'util.test', line: 2 }] })
    const r = find(run(before, after), 'production-must-not-import-test')
    expect(r.status).toBe('fail')
    expect(r.evidence).toEqual([{ source: 'app', target: 'util.test', file: 'app', line: 2, relationType: 'import', origin: 'test-fixture', change: 'introduced' }])
    expect(r.notes[0]).toBe('1 violating edge(s): 1 introduced by this change, 0 pre-existing.')
  })

  it('separates pre-existing violations from introduced ones', () => {
    const before = makeGraph({ nodes: [{ id: 'app' }, { id: 'app2' }, { id: 'util.test', kind: 'test' }], edges: [{ from: 'app', to: 'util.test' }] })
    const after = makeGraph({ nodes: [{ id: 'app' }, { id: 'app2' }, { id: 'util.test', kind: 'test' }], edges: [{ from: 'app', to: 'util.test' }, { from: 'app2', to: 'util.test' }] })
    const r = find(run(before, after), 'production-must-not-import-test')
    expect(r.status).toBe('fail')
    expect(r.evidence.map((e) => `${e.source}:${e.change}`)).toEqual(['app:pre-existing', 'app2:introduced'])
    expect(r.notes[0]).toBe('2 violating edge(s): 1 introduced by this change, 1 pre-existing.')
  })

  it('PASSes when a test imports production code (the reverse direction is allowed)', () => {
    const before = makeGraph({ nodes: [{ id: 'app' }, { id: 'app.test', kind: 'test' }] })
    const after = makeGraph({ nodes: [{ id: 'app' }, { id: 'app.test', kind: 'test' }], edges: [{ from: 'app.test', to: 'app' }] })
    const r = find(run(before, after), 'production-must-not-import-test')
    expect(r.status).toBe('pass')
    expect(r.evidence).toEqual([])
    expect(r.notes).toContain('Module kind is a filename heuristic.')
  })
})

describe('no-new-unresolved-imports', () => {
  it('FAILs when the change adds an unresolved relation, listing file, line, specifier and reason', () => {
    const before = makeGraph({ nodes: [{ id: 'a' }] })
    const after = makeGraph({
      nodes: [{ id: 'a' }],
      unresolved: [{ file: 'a', specifier: './missing', reason: 'no such file', evidence: [{ file: 'a', line: 4, origin: 'js-ts-importer@0.1' }] }],
    })
    const r = find(run(before, after), 'no-new-unresolved-imports')
    expect(r.status).toBe('fail')
    expect(r.evidence).toEqual([{ file: 'a', line: 4, origin: 'js-ts-importer@0.1', specifier: './missing', reason: 'no such file', change: 'introduced' }])
  })

  it('PASSes when an unresolved relation was already present', () => {
    const unresolved = [{ file: 'a', specifier: './missing', reason: 'no such file' }]
    const before = makeGraph({ nodes: [{ id: 'a' }], unresolved })
    const after = makeGraph({ nodes: [{ id: 'a' }], unresolved })
    expect(find(run(before, after), 'no-new-unresolved-imports').status).toBe('pass')
  })
})

describe('cross-area-edges-added (informational)', () => {
  it('reports new cross-area edges with plain counts and never fails', () => {
    const before = makeGraph({ nodes: [{ id: 'ui/a', group: 'ui' }, { id: 'db/b', group: 'db' }, { id: 'ui/c', group: 'ui' }] })
    const after = makeGraph({
      nodes: [{ id: 'ui/a', group: 'ui' }, { id: 'db/b', group: 'db' }, { id: 'ui/c', group: 'ui' }],
      edges: [{ from: 'ui/a', to: 'db/b' }, { from: 'ui/a', to: 'ui/c' }],
    })
    const r = find(run(before, after), 'cross-area-edges-added')
    expect(r.status).toBe('pass')
    expect(r.informational).toBe(true)
    expect(r.evidence.map((e) => `${e.source}=>${e.target}`)).toEqual(['ui/a=>db/b'])
    expect(r.notes[0]).toBe('1 new edge(s) cross an area boundary; 1 new edge(s) stay inside one area.')
  })

  it('is not-applicable when the area sets differ between revisions', () => {
    const before = makeGraph({ nodes: [{ id: 'a', group: 'src' }] })
    const after = makeGraph({ nodes: [{ id: 'a', group: 'core' }] })
    expect(find(run(before, after), 'cross-area-edges-added').status).toBe('not-applicable')
  })
})

describe('user-defined boundaries', () => {
  const uiNoDb = validateRuleSet({ version: 1, boundaries: [{ id: 'ui-no-db', kind: 'area', from: 'ui', notImport: 'db' }] }, makeGraph({ nodes: [{ id: 'x', group: 'ui' }, { id: 'y', group: 'db' }] }))

  it('FAILs an area rule with the introduced violation labelled, and the pre-existing one labelled too', () => {
    const nodes = [{ id: 'ui/a', group: 'ui' }, { id: 'ui/b', group: 'ui' }, { id: 'db/c', group: 'db' }]
    const before = makeGraph({ nodes, edges: [{ from: 'ui/a', to: 'db/c' }] })
    const after = makeGraph({ nodes, edges: [{ from: 'ui/a', to: 'db/c' }, { from: 'ui/b', to: 'db/c' }] })
    const r = find(run(before, after, uiNoDb), 'boundary:ui-no-db')
    expect(r.status).toBe('fail')
    expect(r.evidence.map((e) => `${e.source}:${e.change}`)).toEqual(['ui/a:pre-existing', 'ui/b:introduced'])
    expect(r.notes[0]).toBe('2 violating edge(s): 1 introduced by this change, 1 pre-existing.')
  })

  it('PASSes an area rule when no edge crosses the forbidden direction', () => {
    const nodes = [{ id: 'ui/a', group: 'ui' }, { id: 'db/c', group: 'db' }]
    const before = makeGraph({ nodes, edges: [{ from: 'db/c', to: 'ui/a' }] })
    const after = makeGraph({ nodes, edges: [{ from: 'db/c', to: 'ui/a' }] })
    expect(find(run(before, after, uiNoDb), 'boundary:ui-no-db').status).toBe('pass')
  })

  it('a path prefix matches whole directory segments only', () => {
    const rules = validateRuleSet({ version: 1, boundaries: [{ id: 'ui-db', kind: 'path', from: 'src/ui', notImport: 'src/db' }] }, makeGraph({ nodes: [{ id: 'x' }] }))
    const nodes = [{ id: 'src/ui/a.ts' }, { id: 'src/uix/z.ts' }, { id: 'src/db/d.ts' }]
    const before = makeGraph({ nodes })
    // src/uix is a different directory and must NOT match src/ui.
    const after = makeGraph({ nodes, edges: [{ from: 'src/uix/z.ts', to: 'src/db/d.ts' }] })
    expect(find(run(before, after, rules), 'boundary:ui-db').status).toBe('pass')
    const afterBad = makeGraph({ nodes, edges: [{ from: 'src/ui/a.ts', to: 'src/db/d.ts' }] })
    const bad = find(run(before, afterBad, rules), 'boundary:ui-db')
    expect(bad.status).toBe('fail')
    expect(bad.evidence[0]?.change).toBe('introduced')
  })
})

describe('rule set validation and JSON', () => {
  const graph = makeGraph({ nodes: [{ id: 'a', group: 'ui' }, { id: 'b', group: 'db' }] })

  it('accepts a valid rule set and round-trips through JSON unchanged', () => {
    const rules = validateRuleSet({ version: 1, boundaries: [{ id: 'ui-no-db', kind: 'area', from: 'ui', notImport: 'db' }, { id: 'p', kind: 'path', from: 'src/ui/', notImport: 'src/db' }] }, graph)
    expect(rules.boundaries[1]?.from).toBe('src/ui')
    const text = serializeRuleSet(rules)
    expect(parseRuleSetJson(text, graph)).toEqual(rules)
    expect(serializeRuleSet(parseRuleSetJson(text, graph))).toBe(text)
  })

  it.each([
    ['unknown area id', { version: 1, boundaries: [{ id: 'x', kind: 'area', from: 'ui', notImport: 'nope' }] }],
    ['empty path prefix', { version: 1, boundaries: [{ id: 'x', kind: 'path', from: '', notImport: 'src/db' }] }],
    ['slash-only prefix', { version: 1, boundaries: [{ id: 'x', kind: 'path', from: '/', notImport: 'src/db' }] }],
    ['absolute prefix', { version: 1, boundaries: [{ id: 'x', kind: 'path', from: '/etc', notImport: 'src/db' }] }],
    ['dot-dot prefix', { version: 1, boundaries: [{ id: 'x', kind: 'path', from: 'src/../etc', notImport: 'src/db' }] }],
    ['unknown boundary kind', { version: 1, boundaries: [{ id: 'x', kind: 'module', from: 'ui', notImport: 'db' }] }],
    ['duplicate boundary id', { version: 1, boundaries: [{ id: 'x', kind: 'area', from: 'ui', notImport: 'db' }, { id: 'x', kind: 'area', from: 'db', notImport: 'ui' }] }],
    ['unknown boundary field', { version: 1, boundaries: [{ id: 'x', kind: 'area', from: 'ui', notImport: 'db', extraneous: 'yes' }] }],
    ['unknown rule-set field', { version: 1, boundaries: [], extraneous: 3 }],
    ['wrong version', { version: 2, boundaries: [] }],
    ['boundaries not an array', { version: 1, boundaries: 'none' }],
    ['too many boundaries', { version: 1, boundaries: Array.from({ length: 21 }, (_, i) => ({ id: `b${i}`, kind: 'area', from: 'ui', notImport: 'db' })) }],
    ['hostile id', { version: 1, boundaries: [{ id: '<img onerror=x>', kind: 'area', from: 'ui', notImport: 'db' }] }],
    ['not an object', ['ui', 'db']],
  ])('rejects %s with a typed error', (_label, value) => {
    expect(() => validateRuleSet(value, graph)).toThrow(GuardrailRuleError)
  })

  it('rejects malformed JSON, oversized text and unknown fields inside the JSON text', () => {
    expect(() => parseRuleSetJson('{"version":1,', graph)).toThrow(GuardrailRuleError)
    expect(() => parseRuleSetJson('x'.repeat(MAX_RULESET_JSON_BYTES + 1), graph)).toThrow(GuardrailRuleError)
    expect(() => parseRuleSetJson('{"version":1,"boundaries":[],"__proto__":{"x":1}}', graph)).toThrow(GuardrailRuleError)
    expect(() => parseRuleSetJson('"just a string"', graph)).toThrow(GuardrailRuleError)
    expect(() => parseRuleSetJson('null', graph)).toThrow(GuardrailRuleError)
  })
})

describe('determinism, counts and assumptions', () => {
  it('the same input gives deep-equal output on every run', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 't', kind: 'test' }], edges: [{ from: 'A', to: 'B' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 't', kind: 'test' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }, { from: 'A', to: 't' }] })
    const diff = diffGraphs(before, after)
    expect(evaluateGuardrails(diff, after)).toEqual(evaluateGuardrails(diff, after))
  })

  it('countStatuses returns plain counts only', () => {
    const before = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }] })
    const after = makeGraph({ nodes: [{ id: 'A' }, { id: 'B' }], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] })
    const results = run(before, after)
    expect(countStatuses(results)).toEqual({ pass: 3, fail: 1, notApplicable: 0 })
    expect(Object.keys(countStatuses(results)).sort()).toEqual(['fail', 'notApplicable', 'pass'])
  })

  it('the assumptions text states the static-import and heuristic limits', () => {
    expect(ASSUMPTIONS_AND_LIMITS).toContain('static')
    expect(ASSUMPTIONS_AND_LIMITS).toContain('filename heuristic')
    expect(ASSUMPTIONS_AND_LIMITS).toMatch(/dynamic imports/i) // text begins with a capital letter
  })
})
