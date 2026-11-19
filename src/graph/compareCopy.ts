/**
 * Compare UI copy (M6) — every user-visible comparison string lives here so the
 * banned-phrase audit can scan one place.
 *
 * Language contract (M6, same as M5): comparisons describe STRUCTURAL
 * OBSERVATIONS of two pinned revisions. Guardrails are PASS / FAIL against a
 * deterministic rule with evidence edges, and FAIL means only that the rule's
 * condition is met in the after revision. There is no grade, score or
 * probability, and no sentence may imply that a change will fail at runtime.
 */

export const COMPARE_TITLE = 'Compare two revisions'
export const COMPARE_INTRO =
  'Two revisions of the same public repository are pinned to exact commits and analyzed over the same file selection. The map shows the after revision; the comparison lists what differs between them.'

export const COMPARE_ENTRY_NAV = 'Compare revisions'
export const COMPARE_ENTRY_LANDING = 'Compare two revisions of a repository'
export const COMPARE_ENTRY_HINT =
  'Paste an owner/repo and two refs (tags, branches or commit SHAs), or a github.com/owner/repo/compare/<before>...<after> URL.'

export const COMPARE_REPO_LABEL = 'Repository (owner/repo)'
export const COMPARE_BEFORE_LABEL = 'Before revision'
export const COMPARE_AFTER_LABEL = 'After revision'
export const COMPARE_URL_LABEL = 'Comparison URL (optional)'
export const COMPARE_URL_PLACEHOLDER = 'https://github.com/owner/repo/compare/v1.0.0...v1.1.0'
export const COMPARE_RUN = 'Run comparison'
export const COMPARE_RUNNING = 'Comparing…'
export const COMPARE_PROGRESS_NOTE =
  'Progress shows GitHub API calls and file downloads made by this comparison. Both revisions are pinned to full commit SHAs before any file is read.'

export const COMPARE_DEMO_UNAVAILABLE =
  'Comparisons need two real pinned revisions, so they are not available in the synthetic demo. Analyze a public repository, then compare two of its revisions.'

export const COMPARE_PINNED_HEADING = 'Pinned revisions'
export const COMPARE_BEFORE_TAG = 'BEFORE'
export const COMPARE_AFTER_TAG = 'AFTER'
export const COMPARE_SAME_REVISION =
  'Both references resolve to the same commit, so the comparison is empty by construction.'
export const COMPARE_COPY_SHA = 'Copy full SHA'
export const COMPARE_COPIED_SHA = 'SHA copied'
export const COMPARE_COPY_UNAVAILABLE = 'Copy unavailable in this browser; select the SHA text instead.'

export const COMPARE_SUMMARY_HEADING = 'What differs'
export const COMPARE_CHANGES_HEADING = 'Changed modules'
export const COMPARE_EDGES_ADDED_HEADING = 'Imports added'
export const COMPARE_EDGES_REMOVED_HEADING = 'Imports removed'
export const COMPARE_UNRESOLVED_HEADING = 'Unresolved imports'
export const COMPARE_EVIDENCE_HEADING = 'Evidence'
export const COMPARE_NO_ADDED_EDGES = 'No import edges were added by this change.'
export const COMPARE_NO_REMOVED_EDGES = 'No import edges were removed by this change.'
export const COMPARE_NO_CHANGES = 'The two revisions carry the same analyzed modules and imports.'
export const COMPARE_NO_CHANGED_MODULES = 'No module was added, removed or changed in content.'
export const COMPARE_EVIDENCE_SIDE_AFTER = 'after revision'
export const COMPARE_EVIDENCE_SIDE_BEFORE = 'before revision'
export const COMPARE_RELATION_LABEL = 'relation'
export const COMPARE_ORIGIN_LABEL = 'parser'

export const COMPARE_COVERAGE_HEADING = 'What this comparison covered'
export const COMPARE_COVERAGE_CACHE_NOTE =
  'This comparison reused locally cached snapshots, so the per-run download figures are not stored; each side reports its own coverage record below.'
export const COMPARE_COVERAGE_SELECTED = 'code files compared'
export const COMPARE_COVERAGE_UNION = 'code files in the union of both trees'
export const COMPARE_COVERAGE_CAPPED = 'code files beyond the analysis cap'
export const COMPARE_COVERAGE_OVERSIZED = 'code files over the per-file size limit'
export const COMPARE_COVERAGE_DROPPED = 'code files dropped from both sides (download failed)'
export const COMPARE_COVERAGE_VENDORED = 'vendored files skipped by policy'
export const COMPARE_COVERAGE_BLOBS = 'distinct files downloaded'
export const COMPARE_COVERAGE_REUSED = 'downloads reused for identical blobs'
export const COMPARE_COVERAGE_SCANS_REUSED = 'import scans reused for identical content'
export const COMPARE_COVERAGE_API_CALLS = 'GitHub API calls'
export const COMPARE_COVERAGE_ZERO_CALLS = 'zero API calls — both snapshots were already cached'

export const COMPARE_GUARDRAIL_HEADING = 'Guardrail results'
export const COMPARE_GUARDRAIL_INTRO =
  'Each rule is deterministic and is checked against the after revision. PASS means the rule condition is not met; FAIL means it is met, and the evidence edges are listed. These are plain counts of rules, never a grade.'
export const COMPARE_GUARDRAIL_PASS = 'PASS'
export const COMPARE_GUARDRAIL_FAIL = 'FAIL'
export const COMPARE_GUARDRAIL_NA = 'NOT APPLICABLE'
export const COMPARE_GUARDRAIL_INFORMATIONAL = 'informational — never fails'
export const COMPARE_GUARDRAIL_COUNTS = (pass: number, fail: number, notApplicable: number, informational: number): string =>
  `${pass} passing · ${fail} failing · ${notApplicable} not applicable${informational > 0 ? ` · ${informational} informational` : ''}`
export const COMPARE_GUARDRAIL_EVIDENCE_EMPTY = 'No evidence edges for this rule.'
export const COMPARE_GUARDRAIL_NO_RULES = 'No user-defined boundaries yet.'

export const COMPARE_RULES_HEADING = 'User-defined boundaries'
export const COMPARE_RULES_INTRO =
  'A boundary states that modules in one area (or under one path prefix) must not import another. Rules use the real area ids and directory prefixes of this graph, are stored only in this browser for this repository, and never affect the correctness of the comparison.'
export const COMPARE_RULES_KIND = 'Boundary type'
export const COMPARE_RULES_KIND_AREA = 'Area (group id)'
export const COMPARE_RULES_KIND_PATH = 'Directory prefix'
export const COMPARE_RULES_ID = 'Rule label'
export const COMPARE_RULES_FROM = 'This area / prefix must not import'
export const COMPARE_RULES_NOT_IMPORT = 'this area / prefix'
export const COMPARE_RULES_ADD = 'Add boundary'
export const COMPARE_RULES_REMOVE = 'Remove boundary'
export const COMPARE_RULES_SAVED = 'Boundaries stored in this browser for this repository.'
export const COMPARE_RULES_INVALID = 'That boundary is not valid for this graph.'
export const COMPARE_RULES_LOADED_INVALID =
  'Stored boundaries for this repository no longer match the graph and were ignored. The comparison itself is unaffected.'
export const COMPARE_RULES_JSON_HEADING = 'Rules as JSON'
export const COMPARE_RULES_EXPORT = 'Show JSON'
export const COMPARE_RULES_IMPORT = 'Apply JSON'
export const COMPARE_RULES_JSON_INVALID = 'The JSON could not be applied: it is not a valid boundary rule set for this graph.'
export const COMPARE_RULES_JSON_APPLIED = 'Boundary rules applied from JSON.'
export const COMPARE_RULES_LIMIT = 'Rules are bounded in count and size; malformed input is rejected, never partially applied.'

export const COMPARE_ASSUMPTIONS_HEADING = 'Assumptions and limits'
export const COMPARE_CACHED_BADGE = 'CACHED SNAPSHOTS — ZERO API CALLS'
export const COMPARE_IDENTICAL_BADGE = 'EMPTY DIFF — SAME COMMIT'
export const COMPARE_OVERLAY_LEGEND_HEADING = 'Diff overlay'
export const COMPARE_OVERLAY_ADDED = 'added in the after revision'
export const COMPARE_OVERLAY_MODIFIED = 'content modified (Git blob SHA differs)'
export const COMPARE_OVERLAY_REMOVED_EDGE = 'import removed (ghost overlay, not traversed)'
export const COMPARE_OVERLAY_ADDED_EDGE = 'import added'
export const COMPARE_OVERLAY_REMOVED_NOTE =
  'Removed modules have no position in the after revision, so they are listed in the panel instead of being drawn on the map.'

export const COMPARE_REHEARSE_HEADING = 'Rehearse the changed modules'
export const COMPARE_REHEARSE_INTRO =
  'Runs the existing rehearsal on the after revision with the added and modified modules as the changed set. Removed modules are listed with their dependents from the before revision.'
export const COMPARE_REHEARSE_BUTTON = 'Rehearse the changed modules'
export const COMPARE_REHEARSE_EMPTY = 'This change has no added or modified modules to rehearse in the after revision.'
export const COMPARE_REHEARSE_REMOVED_HEADING = 'Removed modules and their dependents in the before revision'
export const COMPARE_REHEARSE_REMOVED_NOTE =
  'These modules are absent from the after revision, so they cannot be rehearsed on it. Their dependents are read from the before revision edges and describe that revision only.'
export const COMPARE_REHEARSE_NO_DEPENDENTS = 'no direct dependents in the before revision'
export const COMPARE_REHEARSE_LIMITS =
  'The rehearsal reads static import structure only and is the same engine used elsewhere in the app. Static observations only — an import edge is not a runtime statement.'
