/**
 * M6 guardrail engine (pure, deterministic, DOM-free).
 *
 * A guardrail result is PASS / FAIL / NOT-APPLICABLE against an explicit,
 * deterministic rule. FAIL means only: "this rule's condition is met in the
 * after-graph", with the evidence edges that meet it. It never grades the
 * change, never combines results, and never estimates anything.
 *
 * Direction convention (unchanged): an edge `source -> target` means the
 * source imports the target.
 */

import type { DiffResult } from './diff'
import type { RelationType, RepositoryGraph } from './types'

export type GuardrailStatus = 'pass' | 'fail' | 'not-applicable'

export type EvidenceChange = 'introduced' | 'pre-existing'

export interface GuardrailEvidence {
  /** Importer (edge source). Absent for unresolved-relation evidence. */
  source?: string
  /** Imported module (edge target). Absent for unresolved-relation evidence. */
  target?: string
  file: string
  /** 1-based line when the parser recorded one; absent otherwise (never invented). */
  line?: number
  relationType?: RelationType
  /** Parser/resolver origin that produced the evidence line. */
  origin: string
  /** Whether this change introduced the item or it already existed in the before-graph. */
  change?: EvidenceChange
  specifier?: string
  reason?: string
}

export interface GuardrailResult {
  ruleId: string
  title: string
  description: string
  status: GuardrailStatus
  evidence: GuardrailEvidence[]
  notes: string[]
  /** True for rules that report facts and never fail (cross-area edges). */
  informational?: boolean
}

// ---- user boundary rules ------------------------------------------------------------------

export type BoundaryKind = 'area' | 'path'

export interface BoundaryRule {
  /** Short stable label, used in the rule id `boundary:<id>`. */
  id: string
  kind: BoundaryKind
  /** For 'area': a group id. For 'path': a project-relative directory prefix. */
  from: string
  /** The forbidden import target: a group id (area) or directory prefix (path). */
  notImport: string
}

export interface GuardrailRuleSet {
  version: 1
  boundaries: BoundaryRule[]
}

export class GuardrailRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuardrailRuleError'
  }
}

export const MAX_RULESET_JSON_BYTES = 16 * 1024
export const MAX_BOUNDARIES = 20
const MAX_ID_LENGTH = 60
const MAX_PREFIX_LENGTH = 200

const BOUNDARY_FIELDS = ['id', 'kind', 'from', 'notImport'] as const
const RULESET_FIELDS = ['version', 'boundaries'] as const

function normalizePrefix(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/\/+$/, '')
}

function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function validatePrefix(side: string, raw: unknown): string {
  if (typeof raw !== 'string') throw new GuardrailRuleError(`${side} must be a string`)
  const prefix = normalizePrefix(raw)
  if (prefix === '') throw new GuardrailRuleError(`${side} path prefix is empty`)
  if (prefix.length > MAX_PREFIX_LENGTH) throw new GuardrailRuleError(`${side} path prefix is too long`)
  if (prefix.startsWith('/') || /(^|\/)\.\.?(\/|$)/.test(prefix) || hasControlCharacter(prefix)) {
    throw new GuardrailRuleError(`${side} path prefix "${prefix}" must be a relative directory path`)
  }
  return prefix
}

/** Path prefix matches the directory itself and everything beneath it (whole segments only). */
export function pathMatchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/**
 * Validate a rule set against a graph. Throws GuardrailRuleError for any
 * malformed rule, unknown field, empty prefix or area id absent from the graph.
 */
export function validateRuleSet(ruleSet: unknown, graph: RepositoryGraph): GuardrailRuleSet {
  if (typeof ruleSet !== 'object' || ruleSet === null || Array.isArray(ruleSet)) {
    throw new GuardrailRuleError('rule set must be an object')
  }
  const record = ruleSet as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!(RULESET_FIELDS as readonly string[]).includes(key)) throw new GuardrailRuleError(`unknown rule set field "${key}"`)
  }
  if (record.version !== 1) throw new GuardrailRuleError('rule set version must be 1')
  if (!Array.isArray(record.boundaries)) throw new GuardrailRuleError('boundaries must be an array')
  if (record.boundaries.length > MAX_BOUNDARIES) throw new GuardrailRuleError(`at most ${MAX_BOUNDARIES} boundaries are allowed`)

  const areaIds = new Set(graph.groups.map((g) => g.id))
  const seenIds = new Set<string>()
  const boundaries: BoundaryRule[] = record.boundaries.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new GuardrailRuleError(`boundary ${index} must be an object`)
    const fields = item as Record<string, unknown>
    for (const key of Object.keys(fields)) {
      if (!(BOUNDARY_FIELDS as readonly string[]).includes(key)) throw new GuardrailRuleError(`unknown boundary field "${key}"`)
    }
    const id = fields.id
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$/.test(id) || id.length > MAX_ID_LENGTH) {
      throw new GuardrailRuleError(`boundary ${index} needs a short id (letters, digits, space, _ . -)`)
    }
    if (seenIds.has(id)) throw new GuardrailRuleError(`duplicate boundary id "${id}"`)
    seenIds.add(id)
    if (fields.kind !== 'area' && fields.kind !== 'path') throw new GuardrailRuleError(`boundary "${id}" kind must be "area" or "path"`)
    const kind: BoundaryKind = fields.kind
    if (kind === 'area') {
      for (const side of ['from', 'notImport'] as const) {
        const value = fields[side]
        if (typeof value !== 'string' || value === '') throw new GuardrailRuleError(`boundary "${id}" ${side} must be a non-empty area id`)
        if (!areaIds.has(value)) throw new GuardrailRuleError(`boundary "${id}" references unknown area "${value}"`)
      }
      return { id, kind, from: fields.from as string, notImport: fields.notImport as string }
    }
    return {
      id,
      kind,
      from: validatePrefix(`boundary "${id}" from`, fields.from),
      notImport: validatePrefix(`boundary "${id}" notImport`, fields.notImport),
    }
  })
  return { version: 1, boundaries }
}

/** Serialize a validated rule set as stable JSON (fields in a fixed order). */
export function serializeRuleSet(ruleSet: GuardrailRuleSet): string {
  const boundaries = ruleSet.boundaries.map((b) => ({ id: b.id, kind: b.kind, from: b.from, notImport: b.notImport }))
  return JSON.stringify({ version: 1, boundaries })
}

/**
 * Parse and validate rule-set JSON. Oversized text, malformed JSON, unknown
 * fields and invalid rules all throw GuardrailRuleError. Nothing is stored.
 */
export function parseRuleSetJson(text: string, graph: RepositoryGraph): GuardrailRuleSet {
  if (typeof text !== 'string') throw new GuardrailRuleError('rule set must be text')
  if (new TextEncoder().encode(text).length > MAX_RULESET_JSON_BYTES) {
    throw new GuardrailRuleError(`rule set is larger than ${MAX_RULESET_JSON_BYTES} bytes`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new GuardrailRuleError('rule set is not valid JSON')
  }
  return validateRuleSet(parsed, graph)
}

// ---- evaluation ---------------------------------------------------------------------------

/** Plain counts only: no combined figure. */
export function countStatuses(results: readonly GuardrailResult[]): { pass: number; fail: number; notApplicable: number } {
  let pass = 0
  let fail = 0
  let notApplicable = 0
  for (const r of results) {
    if (r.status === 'pass') pass += 1
    else if (r.status === 'fail') fail += 1
    else notApplicable += 1
  }
  return { pass, fail, notApplicable }
}

const ASSUMPTIONS_AND_LIMITS_TEXT = [
  'Assumptions and limits of these guardrails:',
  '- Only static, literal imports are seen. Dynamic imports with computed specifiers, runtime require() resolution and plugin loading are invisible.',
  '- Languages the analyzer does not parse are invisible. Files skipped by size, count or vendored policy are invisible.',
  '- Areas are derived from directory structure (or explicit groups). They are an abstraction over the source tree, not the runtime architecture.',
  '- Node kind (test, module, entrypoint, config, script) comes from a filename heuristic, not from how the code is used.',
  '- A FAIL means a rule condition is met in the after-graph and lists the evidence edges. It does not say the change is wrong or that anything will fail at runtime.',
  '- Results are structural observations of this snapshot, pinned to the commit SHAs shown with the comparison.',
].join('\n')

export const ASSUMPTIONS_AND_LIMITS: string = ASSUMPTIONS_AND_LIMITS_TEXT

function sortEvidence(items: GuardrailEvidence[]): GuardrailEvidence[] {
  const key = (e: GuardrailEvidence) => `${e.source ?? ''}\u0000${e.target ?? ''}\u0000${e.file}\u0000${String(e.line ?? 0).padStart(9, '0')}\u0000${e.specifier ?? ''}`
  return items.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
}

export function evaluateGuardrails(diff: DiffResult, afterGraph: RepositoryGraph, rules?: GuardrailRuleSet): GuardrailResult[] {
  const kindOf = new Map(afterGraph.nodes.map((n) => [n.id, n.kind] as const))
  const groupOf = new Map(afterGraph.nodes.map((n) => [n.id, n.groupId] as const))
  const introducedEdgeIds = new Set(diff.edges.added.map((e) => e.id))
  const edgeEvidence = (edge: { source: string; target: string; relationType: RelationType; evidence: Array<{ file: string; line?: number; origin: string }> }, change: EvidenceChange): GuardrailEvidence[] =>
    edge.evidence.map((ev) => ({
      source: edge.source,
      target: edge.target,
      file: ev.file,
      ...(ev.line === undefined ? {} : { line: ev.line }),
      relationType: edge.relationType,
      origin: ev.origin,
      change,
    }))
  const results: GuardrailResult[] = []

  // 1. no-new-cycles -------------------------------------------------------------------------
  {
    const introduced = diff.cycles.introduced.filter((c) => c.members.length >= 2)
    const evidence = sortEvidence(introduced.flatMap((c) => c.changedEdges.flatMap((e) => edgeEvidence(e, 'introduced'))))
    const notes: string[] = []
    for (const cycle of introduced) notes.push(`introduced cycle: ${cycle.members.join(' → ')}`)
    const preExisting = diff.cycles.unchanged.filter((c) => c.length >= 2)
    for (const members of preExisting) notes.push(`pre-existing cycle unchanged: ${members.join(' → ')}`)
    if (preExisting.length === 0 && introduced.length === 0) notes.push('no import cycles of two or more modules in either revision')
    results.push({
      ruleId: 'no-new-cycles',
      title: 'No new import cycles',
      description: 'FAIL when this change creates a strongly connected import loop of two or more modules that did not exist before. Cycles already present are listed as notes only.',
      status: introduced.length > 0 ? 'fail' : 'pass',
      evidence,
      notes,
    })
  }

  // 2. production-must-not-import-test -------------------------------------------------------
  {
    const violations = afterGraph.edges.filter((e) => kindOf.get(e.source) !== 'test' && kindOf.get(e.target) === 'test')
    const evidence = sortEvidence(violations.flatMap((e) => edgeEvidence(e, introducedEdgeIds.has(e.id) ? 'introduced' : 'pre-existing')))
    const introducedCount = violations.filter((e) => introducedEdgeIds.has(e.id)).length
    results.push({
      ruleId: 'production-must-not-import-test',
      title: 'Production code does not import test code',
      description: 'FAIL when a non-test module imports a test module. Kind is a filename heuristic (test_*.py, *.test.*, tests/ directories), not a usage fact.',
      status: violations.length > 0 ? 'fail' : 'pass',
      evidence,
      notes: [
        `${violations.length} violating edge(s): ${introducedCount} introduced by this change, ${violations.length - introducedCount} pre-existing.`,
        'Module kind is a filename heuristic.',
      ],
    })
  }

  // 3. no-new-unresolved-imports -------------------------------------------------------------
  {
    const evidence = sortEvidence(diff.unresolved.added.map((u) => ({
      file: u.file,
      ...(u.evidence?.[0]?.line === undefined ? {} : { line: u.evidence[0].line }),
      origin: u.evidence?.[0]?.origin ?? 'unknown',
      specifier: u.specifier,
      reason: u.reason,
      change: 'introduced' as const,
    })))
    results.push({
      ruleId: 'no-new-unresolved-imports',
      title: 'No new unresolved imports',
      description: 'FAIL when this change adds import statements that do not resolve to an analyzed file. Unresolved entries are listed with file, line, specifier and reason.',
      status: diff.unresolved.added.length > 0 ? 'fail' : 'pass',
      evidence,
      notes: [`${diff.unresolved.removed.length} unresolved relation(s) removed by this change.`],
    })
  }

  // 4. cross-area-edges-added (informational) ------------------------------------------------
  if (diff.groups.groupingDiffers) {
    results.push({
      ruleId: 'cross-area-edges-added',
      title: 'Cross-area imports added',
      description: 'Reports new import edges whose importer and imported module belong to different areas. Informational; never fails.',
      status: 'not-applicable',
      evidence: [],
      notes: ['The two revisions use different area sets, so areas cannot be compared.'],
      informational: true,
    })
  } else {
    const crossing = diff.edges.added.filter((e) => groupOf.get(e.source) !== groupOf.get(e.target))
    const evidence = sortEvidence(crossing.flatMap((e) => e.evidence.map((ev) => ({
      source: e.source,
      target: e.target,
      file: ev.file,
      ...(ev.line === undefined ? {} : { line: ev.line }),
      relationType: e.relationType,
      origin: ev.origin,
      change: 'introduced' as const,
    }))))
    results.push({
      ruleId: 'cross-area-edges-added',
      title: 'Cross-area imports added',
      description: 'Reports new import edges whose importer and imported module belong to different areas. Informational; never fails.',
      status: 'pass',
      evidence,
      notes: [`${crossing.length} new edge(s) cross an area boundary; ${diff.edges.added.length - crossing.length} new edge(s) stay inside one area.`],
      informational: true,
    })
  }

  // 5. user-defined boundaries ---------------------------------------------------------------
  for (const boundary of rules?.boundaries ?? []) {
    const inFrom = (path: string, groupId: string): boolean =>
      boundary.kind === 'area' ? groupId === boundary.from : pathMatchesPrefix(path, boundary.from)
    const inTarget = (path: string, groupId: string): boolean =>
      boundary.kind === 'area' ? groupId === boundary.notImport : pathMatchesPrefix(path, boundary.notImport)
    const violations = afterGraph.edges.filter((e) => {
      const sourceGroup = groupOf.get(e.source) ?? ''
      const targetGroup = groupOf.get(e.target) ?? ''
      return inFrom(e.source, sourceGroup) && inTarget(e.target, targetGroup)
    })
    const evidence = sortEvidence(violations.flatMap((e) => edgeEvidence(e, introducedEdgeIds.has(e.id) ? 'introduced' : 'pre-existing')))
    const introducedCount = violations.filter((e) => introducedEdgeIds.has(e.id)).length
    results.push({
      ruleId: `boundary:${boundary.id}`,
      title: `Boundary "${boundary.id}"`,
      description: boundary.kind === 'area'
        ? `FAIL when a module in area "${boundary.from}" imports a module in area "${boundary.notImport}".`
        : `FAIL when a module under "${boundary.from}" imports a module under "${boundary.notImport}".`,
      status: violations.length > 0 ? 'fail' : 'pass',
      evidence,
      notes: [`${violations.length} violating edge(s): ${introducedCount} introduced by this change, ${violations.length - introducedCount} pre-existing.`],
    })
  }

  return results
}
