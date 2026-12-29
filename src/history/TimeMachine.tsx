import { useEffect, useMemo, useRef, useState } from 'react'
import App from '../App'
import { buildGraphIndex } from '../graph/graphUtils'
import { buildGroupColorMap } from '../graph/groupColors'
import { buildUniverse } from '../graph/universe'
import type { View } from '../state/navigation'
import { githubHistory, parseRequest, type HistoryCache, type Sequence, type Slot } from './github'
import { align, referenceLayout } from './layout'
import { HistoryError, readHistory } from './reader'
import { adjacent, measure } from './evolution'
import { Evidence } from './Evidence'
import { overlayForDiff } from '../graph/compare'
import './history.css'

const origins = {git:'Local Git',github:'Public GitHub',synthetic:'Synthetic'}
const name = (f:Slot) => f.status === 'unresolved' ? f.requested : f.revision
const home = () => { window.location.hash = '#/' }

export function TimeMachine() {
  const [series,setSeries] = useState<Sequence>()
  const [repo,setRepo] = useState('')
  const [refs,setRefs] = useState('')
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const cache = useRef<HistoryCache>(new Map())
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  async function start(file?: File) {
    task.current?.abort()
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setMessage(file ? 'Checking history…' : 'Checking revisions…')
    try {
      const result = file ? await readHistory(file) : await githubHistory(parseRequest(repo.trim(),refs),
        cache.current, controller.signal, text => { if (!controller.signal.aborted) setMessage(text) })
      if (controller.signal.aborted) return
      if (!file) setRefs(result.frames.map(f=>f.status === 'unresolved' ? f.requested : f.revision).join('\n'))
      setSeries(result)
      setMessage('')
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof HistoryError ? error.message : 'Could not open this history.')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  if (series) return <Player series={series} replace={() => setSeries(undefined)} />
  const count = refs.trim() ? refs.trim().split(/[\s,]+/).length : 0
  return <main className="tm-start">
    <a href="#/" className="brand-name">◈ ChangeScope</a>
    <section>
      <small>Plate 13 / Revision study</small>
      <h1>Architecture <em>Time Machine</em></h1>
      <p>Follow imports, files and cycles through a selection of revisions, oldest first.</p>
      <div className="tm-sources">
        <div>
          <small>01 / Offline</small>
          <h2>Open a history</h2>
          <p>Choose a CLI export or a synthetic fixture. A folder alone has no accessible Git history.</p>
          <label className="tm-file">Choose .history.json
            <input type="file" aria-label="Choose .history.json" accept=".json" disabled={busy}
              onChange={e=>{const file=e.target.files?.[0]; e.target.value=''; if(file) void start(file)}} />
          </label>
          <p>1–20 frames · 32 MiB maximum<br/>Stays in memory on this device.</p>
        </div>
        <form onSubmit={e=>{e.preventDefault(); void start()}}>
          <small>02 / Public GitHub</small>
          <h2>Sample revisions</h2>
          <label>Repository<input required disabled={busy} value={repo} placeholder="owner/repository" onChange={e=>setRepo(e.target.value)} /></label>
          <label>1–6 tags, branches or SHAs<textarea required disabled={busy} rows={3} value={refs} placeholder="v1.0, v1.1, main" onChange={e=>setRefs(e.target.value)}/></label>
          <p>Up to {Math.min(count || 1,6)*164} API calls · 160 files per revision. Pinned results replay from memory until you leave.</p>
          <button disabled={busy}>Analyze revisions →</button>
        </form>
      </div>
      <div className="tm-status" role="status">{message}</div>
      {busy && <button onClick={()=>{task.current?.abort();setBusy(false);setMessage('Cancelled. Choose a file or retry.')}}>Cancel</button>}
    </section>
  </main>
}

function Player({series,replace}:{series:Sequence;replace:()=>void}) {
  const {frames,origin,identity} = series
  const [at,setAt] = useState(0)
  const [playing,play] = useState(false)
  const [speed,setSpeed] = useState(1)
  const selection = useRef<View>({kind:'overview'})
  const [open,show] = useState(false)
  const [epoch,refresh] = useState(0)
  const trend = useMemo(()=>frames.map(measure),[frames])
  const diff = useMemo(()=>adjacent(series,at),[series,at])
  const overlay = useMemo(()=>diff && overlayForDiff(diff),[diff])
  const frame = frames[at]
  const last = frames.length-1
  const graph = frame.status === 'ready' ? frame.graph : null
  const reference = useMemo(()=>referenceLayout(series),[series])
  const colors = useMemo(()=>buildGroupColorMap([...new Set(frames.flatMap(f=>f.status==='ready'?f.graph.groups.map(g=>g.id):[]))]),[frames])
  const session = useMemo(()=>{
    if (!graph?.nodes.length) return null
    const {source,revision,analyzedAt} = graph.repository
    const index = buildGraphIndex(graph)
    return {key:String(at),graph,index,groupColors:colors,universe:align(buildUniverse(graph,index),reference),
      provenance:{source,identity,sourceLabel:origins[origin],revision,revisionShort:revision?.slice(0,10) ?? null,
        analyzedAt,notes:graph.coverage.notes,cached:frame.status==='ready' && !!frame.cached}}
  },[graph,at,identity,origin,colors,reference,frame])
  useEffect(()=>{
    if (!playing) return
    const timer = window.setTimeout(()=>{
      setAt(at+1)
      if(at+1===last) play(false)
    },2400/speed)
    return ()=>window.clearTimeout(timer)
  },[at,last,playing,speed])
  useEffect(()=>{if (!session) selection.current={kind:'overview'}},[session])
  const move = (next:number) => {play(false);setAt(next)}
  const selected = selection.current
  const keep = selected.kind==='focus' ? session?.index.nodeById.has(selected.moduleId) :
    selected.kind==='group' && session?.index.groupById.has(selected.groupId)
  return <div className="tm-player" onPointerDownCapture={event=>{
    if (playing && (event.target as Element).closest('.app-shell')) play(false)
  }} onFocusCapture={event=>{
    if (playing && event.target.closest('.app-shell')) play(false)
  }}>
    <section className="tm-strip" aria-label="Architecture timeline">
      <div className="tm-title"><strong>Time Machine</strong><small>{origins[origin]} · sampled</small></div>
      <div className="tm-controls">
        <button aria-label="Previous revision" disabled={!at} onClick={()=>move(at-1)}>←</button>
        <button className="tm-play" disabled={!last} onClick={()=>{if(at===last)setAt(0);play(!playing)}}>{playing?'Pause':'Play'}</button>
        <button aria-label="Next revision" disabled={at===last} onClick={()=>move(at+1)}>→</button>
        <select aria-label="Playback speed" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>
          {[0.5,1,2].map(n=><option key={n} value={n}>{n}×</option>)}
        </select>
      </div>
      <div className="tm-track">
        <div className="tm-read" role="status"><b>{at+1} / {frames.length}</b>
          <span title={name(frame)}>{name(frame).slice(0,12)}</span>
          {frame.status!=='unresolved' && frame.committedAt && <time dateTime={frame.committedAt}>{frame.committedAt.slice(0,10)}</time>}
          <span>{trend[at]?.coverage==='Partial' && 'Partial · '}{graph ? graph.nodes.length+(graph.nodes.length===1?' file':' files')+' · '+graph.edges.length+(graph.edges.length===1?' edge':' edges') : 'Gap'}</span>
        </div>
        <div className="tm-axis">
          {frames.map((f,i)=><i key={i} className={(f.status==='ready'?'':'gap ')+(i===at?'current':'')} />)}
        </div>
        <input type="range" aria-label="Revision" disabled={!last} min={0} max={last} value={at}
          aria-valuetext={(at+1)+' of '+frames.length+' · '+name(frame)+' · '+frame.status}
          onChange={e=>move(Number(e.target.value))} />
      </div>
      <div className="tm-actions">
        <button className="tm-evolve" aria-haspopup="dialog" onClick={()=>{play(false);show(true)}}>Evolution</button>
        <button onClick={replace}>New history</button>
      </div>
    </section>
    {open && <Evidence series={series} at={at} trend={trend} diff={diff} close={()=>show(false)} visit={(i,id)=>{
      show(false)
      if(id) {
        selection.current={kind:'focus',moduleId:id}
        refresh(epoch+1)
      }
      move(i)
    }} />}
    {session ? <App key={at+'-'+epoch} session={session} isDemo={false} onExit={home}
      onCompare={()=>{}} onApplyRules={()=>{}}
      timeline={{overlay,initial:keep?selected:{kind:'overview'},changed:view=>{selection.current=view},universe:session.universe}} />
      : <main className="tm-gap"><section>
        <small>{identity} · {name(frame)}</small>
        <h1>{graph?'No analyzed modules':'Snapshot unavailable'}</h1>
        <p>{frame.status==='ready'?'Empty selection':frame.reason==='limit'?'Size or API limit reached':frame.reason==='duplicate'?'Already sampled at another position':frame.status==='unresolved'?'Could not pin this ref':frame.reason} · {graph?'No map to draw.':'No changes inferred across this gap.'}</p>
        <button onClick={replace}>Choose history or retry</button> <a href="#/">Home</a>
      </section></main>}
  </div>
}
