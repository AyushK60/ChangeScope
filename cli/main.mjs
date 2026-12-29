import { parseArgs } from 'node:util'
import * as engine from './generated/engine.mjs'
import { check, InputError, Limit, folder, location, relativeName, rulesText, output } from './io.mjs'

const help = `ChangeScope · offline static import analysis
  changescope analyze [folder]       module graph (JSON) or summary
  changescope rehearse PATH          candidate dependents of a relative module
  changescope report                 coverage report
  changescope compare BASE HEAD      [--rules FILE] [--fail-new-cycles]
  changescope history (--last N | REV...) --out FILE.history.json
Options
  --repo DIR   --label NAME   --exclude PATH[,PATH] (repeatable)
  --format text|json|html|csv    --json    --out NEW_FILE
  --table coverage|dependents|evidence|tests|changes|guardrails (CSV)
History takes 1–20 first-parent commits or explicit oldest-first revisions.
Exit 0 success, 1 enforced violation, 2 input, 3 operational failure.
Static evidence cannot establish runtime breakage.`

function parse() {
  const options = {}
  for (const key of ['repo','label','format','table','out','last','rules']) options[key]={type:'string'}
  options.exclude={type:'string',multiple:true}
  for (const key of ['help','json','fail-new-cycles']) options[key]={type:'boolean'}
  options.help.short='h'
  try {
    const result = parseArgs({options,allowPositionals:true,tokens:true})
    const seen = new Set()
    for (const t of result.tokens) if (t.kind==='option') {
      if ((t.name!=='exclude' && seen.has(t.name)) || t.value==='') throw Error()
      seen.add(t.name)
    }
    return result
  } catch { throw new InputError('Unknown, repeated or invalid option. See --help.') }
}

// Fail closed instead of changing the identity of edges or collapsing unresolved evidence.
function screen(value) {
  const sensitive = /[\p{Cc}\p{Cf}<\\]|:\/\/|(?:^|[\s"'(=])(?:[a-z]:)?\/(?=\S)|(?:gh[pousr]_|github_pat_|AKIA|sk-)[\w-]{12,}|(?:password|token|secret|api[_-]?key)\s*[:=]|:[^/\s:@]+@/iu
  JSON.stringify(value,(key,v)=>{
    check(!sensitive.test(key) && !(typeof v==='string' && sensitive.test(v)),
      'Unsafe path or sensitive evidence. Exclude the affected files.')
    return v
  })
}

function render(result,format,table) {
  if (format==='text') return result.lines.join('\n')+'\n'
  if (format==='json') return JSON.stringify(result.graph ?? result.doc)+'\n'
  // The shared HTML template has two browser-only provenance strings.
  if (format==='html') return engine.serializeReportHtml(result.doc)
    .replace('<footer><p class="fineprint">Generated locally in the browser on','<footer><p class="fineprint">Generated locally by the CLI on')
    .replace('not recorded (comparison assembled from cached snapshots)','not applicable (local Git objects)')
  const tables = engine.reportTables(result.doc)
  const selected = table ? tables.find(t=>t.name===table) : tables[0]
  check(selected,'Choose a CSV table from '+tables.map(t=>t.name).join(', ')+'.')
  return engine.tableToCsv(selected)
}

async function main() {
  const {values:v,positionals:[cmd,...args]} = parse()
  if (v.help || process.argv.length===2) return console.log(help)
  const history = cmd==='history', compare = cmd==='compare'
  const format = v.format ?? (v.json || history ? 'json' : 'text')
  check(['text','json','html','csv'].includes(format) && !(v.json && v.format) && (!v.table || format==='csv'),'Invalid format or CSV option.')
  check((compare || !(v.rules || v['fail-new-cycles'])) && (history || !v.last),'Policy options require compare. --last requires history.')
  check(history || (compare && args.length===2) || (cmd==='analyze' && args.length<=1 && !(args.length && v.repo)) ||
    (cmd==='rehearse' && args.length===1) || (cmd==='report' && !args.length),'Invalid command or arguments. See --help.')
  const label = v.label ?? (history || compare ? 'Local Git' : 'Local folder')
  check(/^[a-z0-9][a-z0-9._ -]{0,63}$/i.test(label) && !/[. ]$/.test(label),'Choose a portable repository label.')
  screen(label)
  const exclusions = (v.exclude??[]).flatMap(s=>s.split(',')).map(s=>relativeName(s.trim().replace(/\/$/,''))).join(',')
  const root = location(v.repo ?? (cmd==='analyze' ? args[0] : undefined) ?? '.')
  const epoch = process.env.SOURCE_DATE_EPOCH
  const date = epoch === undefined ? (format==='json' && !history ? new Date(0) : new Date()) : new Date(Number(epoch)*1000)
  check(Number.isFinite(date.getTime()),'Invalid SOURCE_DATE_EPOCH.')
  async function analyze({entries,skipped},sha=null) {
    const graph = await engine.analyze(entries,exclusions,skipped,label,sha,date)
    screen(graph)
    return graph
  }
  let result, graph
  if (history || compare) {
    const { repository } = await import('./git.mjs')
    const git = repository(root,analyze)
    if (history) {
      check(format==='json' && v.out?.endsWith('.history.json'),'History requires --out NAME.history.json.')
      return git.writeHistory(args,v.last,label,v.out)
    }
    const rules = v.rules && rulesText(v.rules,engine.MAX_RULESET_JSON_BYTES)
    const ids = args.map(git.resolve)
    const before = await git.snapshot(ids[0])
    graph = await git.snapshot(ids[1])
    result = engine.compare(before,graph,rules,v['fail-new-cycles'],date)
    screen(result.doc.body.boundaries)
    result.lines.unshift('Base skips '+JSON.stringify(before.coverage.stats.filesSkippedByReason))
  } else {
    graph = await analyze(folder(root))
    const path = cmd==='rehearse' ? relativeName(args[0].replace(/^\.\//,'')) : undefined
    check(!path || graph.nodes.some(n=>n.id===path),'Module absent. Check relative spelling and coverage.')
    result = engine.localReport(graph,path,date)
    if (cmd==='analyze') result.graph = graph
  }
  const skips = graph.coverage.stats.filesSkippedByReason
  result.lines.unshift(label+' · '+graph.nodes.length+' modules · '+graph.edges.length+' imports · '+graph.unresolved.length+' unresolved',
    'Skipped '+JSON.stringify(skips))
  result.lines.push('Static import evidence only. Runtime effects are unverified.')
  output(v.out,render(result,format,v.table))
  if (result.failed) {
    console.error('Enforced guardrail failed. Review the comparison evidence.')
    process.exitCode=1
  }
}

main().catch(e=>{
  const input = e instanceof InputError || e instanceof engine.GuardrailRuleError ||
    /^(No readable|Duplicate path|Unsafe or ambiguous|A file also)/.test(e.message)
  process.exitCode = input ? 2 : 3
  console.error(e instanceof InputError ? e.message :
    e instanceof engine.GuardrailRuleError ? 'Invalid boundary rules. Check version, fields, IDs and paths.' :
    input ? 'Check for readable sources, exclusions and unique safe names.' :
    e.code==='EEXIST' ? 'Output exists. Choose a new file.' :
    e instanceof Limit || e.message.startsWith('More than') ? 'Resource limit exceeded. Select a smaller input.' :
    'Could not complete analysis. Check local paths, permissions and Git object availability.')
})
