import { HISTORY_FORMAT, MAX_HISTORY_BYTES, MAX_HISTORY_FRAMES, type HistoryBundle } from '../exchange/history'
import { validateRepositoryGraph } from '../graph/graphUtils'
import type { RepositoryGraph } from '../graph/types'

export class HistoryError extends Error {}
function check(ok: unknown, field = 'snapshot'): asserts ok {
  if (!ok) throw new HistoryError('Invalid history ' + field + '. Check the v1 format and limits.')
}

function record(value: unknown, fields: string): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
  const allowed = fields.split(' ')
  check(Object.keys(value).every(k => allowed.includes(k)), 'fields')
}

function list(value: unknown, max: number): unknown[] {
  check(Array.isArray(value) && value.length <= max, 'list size')
  return value
}

function count(value: unknown, min = 0): asserts value is number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min, 'count or position')
}

function label(value: unknown, max = 1024, empty = false): asserts value is string {
  check(typeof value === 'string' && value.length <= max && (empty || value.trim()) &&
    !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]|<\/?[a-z!][^>]*>|github_pat_|gh[pousr]_|-----BEGIN .*PRIVATE KEY/iu.test(value), 'text')
}

function relative(value: unknown): asserts value is string {
  label(value)
  check(!/[\\:<>]/.test(value) && value.split('/').every(segment =>
    segment.trim() && segment !== '.' && segment !== '..' && segment === segment.trim()), 'relative path')
}

export function utc(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19)
}

const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const languages = ['typescript', 'javascript', 'python']
function evidence(raw: unknown, file: string) {
  const items = list(raw, 4096)
  check(items.length, 'evidence')
  for (const item of items) {
    record(item, 'file origin line column note')
    check(item.file === file, 'evidence source')
    label(item.origin, 128)
    check(/^[a-z0-9@][a-z0-9_@.+:-]*$/i.test(item.origin), 'parser origin')
    if ('note' in item) label(item.note, 4096, true)
    if ('line' in item) count(item.line, 1)
    if ('column' in item) count(item.column, 1)
  }
}

function coverage(raw: unknown, byLanguage: Map<string, number>, size: number, unresolved: number) {
  record(raw, 'supportedFiles skippedFiles notes stats')
  check(raw.supportedFiles === size, 'coverage')
  count(raw.skippedFiles)
  for (const note of list(raw.notes, 2048)) label(note, 4096, true)
  if (!('stats' in raw)) return
  const s = raw.stats
  const numbers = 'repositoryCodeFiles importsAnalyzed externalImports unresolved dynamicImports requireSyntaxImports'
  const maps = ['filesAnalyzedByLanguage', 'filesSkippedByReason', 'externalImportsByReason']
  record(s, numbers + ' pythonStarImports pythonDynamicNonLiteral ' + maps.join(' '))
  for (const key of numbers.split(' ')) count(s[key])
  for (const key of ['pythonStarImports', 'pythonDynamicNonLiteral']) if (key in s) count(s[key])
  count(s.repositoryCodeFiles, size)
  check(s.unresolved === unresolved, 'unresolved count')
  for (const key of maps) {
    const map = s[key]
    check(map && typeof map === 'object' && !Array.isArray(map) && Object.keys(map).length <= 512)
    for (const [name, n] of Object.entries(map)) {
      label(name, 512)
      check(!['__proto__', 'constructor', 'prototype'].includes(name))
      count(n)
      if (key === maps[0]) check(languages.includes(name) && n === (byLanguage.get(name) ?? 0))
    }
    if (key === maps[0]) check([...byLanguage.keys()].every(lang => Object.hasOwn(map, lang)))
  }
}

export function validateSnapshot(raw: unknown, source: string, identity: string, revision: string): asserts raw is RepositoryGraph {
  record(raw, 'schemaVersion repository nodes groups edges unresolved coverage')
  const repo = raw.repository
  record(repo, 'source identity revision analyzedAt languages')
  check(raw.schemaVersion === '0.1' && repo.source === source && repo.identity === identity &&
    repo.revision === revision && utc(repo.analyzedAt), 'provenance')
  const langs = list(repo.languages, 3)
  const nodes = new Set<string>()
  const membership = new Map<string, string>()
  const byLanguage = new Map<string, number>()
  for (const node of list(raw.nodes, 3000)) {
    record(node, 'id path groupId language kind blobSha')
    relative(node.path)
    relative(node.groupId)
    label(node.language)
    label(node.kind)
    check(node.id === node.path && !nodes.has(node.id) && languages.includes(node.language) &&
      ['module', 'entrypoint', 'script', 'test', 'config'].includes(node.kind), 'module')
    if ('blobSha' in node) check(typeof node.blobSha === 'string' && sha.test(node.blobSha))
    nodes.add(node.id)
    byLanguage.set(node.language, 1 + (byLanguage.get(node.language) ?? 0))
    membership.set(node.id, node.groupId)
  }
  check(langs.length === byLanguage.size && [...byLanguage.keys()].every(l => langs.includes(l)), 'languages')
  const groups = new Set<string>()
  for (const group of list(raw.groups, 512)) {
    record(group, 'id label parentId nodeIds method note')
    relative(group.id)
    label(group.label)
    label(group.method)
    if ('note' in group) label(group.note, 4096, true)
    if (group.parentId !== null) relative(group.parentId)
    check(!nodes.has(group.id) && !groups.has(group.id) && ['directory','explicit','detected'].includes(group.method), 'group')
    groups.add(group.id)
    for (const id of list(group.nodeIds, nodes.size)) {
      relative(id)
      check(membership.get(id) === group.id && membership.delete(id), 'membership')
    }
  }
  check(!membership.size, 'membership')
  const ids = new Set<string>()
  const keys = new Set<string>()
  for (const edge of list(raw.edges, 30000)) {
    record(edge, 'id source target relationType evidence')
    label(edge.id, 2200)
    check(!/^(?:agg:|\/)|\\|:\/|(?:^|\/)\.\.(?:\/|$)/i.test(edge.id), 'edge ID')
    relative(edge.source)
    relative(edge.target)
    label(edge.relationType)
    const key = [edge.source, edge.target, edge.relationType].join('\0')
    check(!ids.has(edge.id) && !keys.has(key) && nodes.has(edge.source) && nodes.has(edge.target) &&
      ['import','type-import','dynamic-import','re-export'].includes(edge.relationType), 'dependency')
    keys.add(key)
    ids.add(edge.id)
    evidence(edge.evidence, edge.source)
  }
  const unresolved = list(raw.unresolved, 30000)
  for (const item of unresolved) {
    record(item, 'file reason specifier evidence')
    relative(item.file)
    check(nodes.has(item.file))
    label(item.reason)
    label(item.specifier)
    check(!/^(?:[a-z]+:|[/\\])/i.test(item.specifier), 'specifier')
    if ('evidence' in item) evidence(item.evidence, item.file)
  }
  coverage(raw.coverage, byLanguage, nodes.size, unresolved.length)
  // All nested shapes checked above. Delegate hierarchy and graph invariants to the shared validator.
  check(!validateRepositoryGraph(raw as unknown as RepositoryGraph).length, 'graph')
}

function validate(raw: unknown): asserts raw is HistoryBundle {
  record(raw, 'format origin identity frames')
  const { identity, origin } = raw
  relative(identity)
  check(raw.format === HISTORY_FORMAT && (origin === 'git' || origin === 'github' || origin === 'synthetic'), 'format or origin')
  if (origin === 'github') check(/^[a-z0-9-]{1,39}\/[\w.-]{1,100}$/i.test(identity), 'GitHub identity')
  const seen = new Set<string>()
  for (const f of list(raw.frames, MAX_HISTORY_FRAMES)) {
    record(f, 'revision committedAt status graph reason')
    check(f.status === 'ready' ? !('reason' in f) : !('graph' in f), 'frame shape')
    label(f.revision, 128)
    check(origin === 'synthetic' ? /^[\w.-]+$/.test(f.revision) && !sha.test(f.revision) : sha.test(f.revision), 'revision')
    check(!seen.has(f.revision) && (f.committedAt === null || utc(f.committedAt)), 'sequence or date')
    seen.add(f.revision)
    if (f.status === 'ready') validateSnapshot(f.graph, origin === 'git' ? 'local' : origin, identity, f.revision)
    else check(f.status === 'missing' && (f.reason === 'unavailable' || f.reason === 'cancelled' || f.reason === 'limit'), 'missing frame')
  }
  check(seen.size, 'frame count')
}

export async function readHistory(file: File): Promise<HistoryBundle> {
  if (!/\.history\.json$/i.test(file.name) || file.size > MAX_HISTORY_BYTES)
    throw new HistoryError('Choose a .history.json file up to 32 MiB.')
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  } catch {
    throw new HistoryError('Could not read UTF-8 JSON. Check the file and try again.')
  }
  validate(value)
  return value
}
