import { useEffect, useRef, useState, type ReactNode } from 'react'
import { downloadSummary } from './summary'
import type { Sequence } from './github'
import { limitations, revisionOf, type adjacent, type measure } from './evolution'

interface Props {
  series:Sequence
  at:number
  trend:ReturnType<typeof measure>[]
  diff:ReturnType<typeof adjacent>
  close:()=>void
  visit:(position:number,path?:string)=>void
}

function Rows<T>({items,title,row}:{items:T[];title:string;row:(item:T)=>ReactNode}) {
  const [limit,more] = useState(20)
  if(!items.length) return null
  return <section><h3>{title} · {items.length}</h3>
    <ul>{items.slice(0,limit).map((item,i)=><li key={i}>{row(item)}</li>)}</ul>
    {limit<items.length && <button onClick={()=>more(limit+20)}>Show more</button>}
  </section>
}

export function Evidence({series,at,trend,diff,close,visit}:Props) {
  const [message,announce] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el = dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  const {frames,identity,origin} = series
  const f = frames[at], facts = trend[at]
  const max = Math.max(1,...trend.map(t=>t?.modules ?? 0))
  const file = (id:string,i:number) => <button className="tm-path" onClick={()=>visit(i,id)}>{id}</button>
  return <dialog ref={dialog} aria-labelledby="tm-heading" className="tm-dialog" onCancel={close}
    onKeyDown={e=>e.stopPropagation()}>
    <header><small>{origin} · {identity}</small><button onClick={close}>Close</button></header>
    <h2 id="tm-heading">Architectural evolution</h2>
    <code>{at+1} / {frames.length} · {revisionOf(f)}</code>
    <p>{f.status!=='unresolved' && f.requested && <>Requested {f.requested} · {f.cached?'Memory cache':'GitHub API'} · </>}
      {f.status==='unresolved'?'Unpinned':f.committedAt ?? 'Commit time unknown'}
      {f.status!=='ready' && ' · '+f.reason}</p>
    {facts && <p><b>{facts.coverage} coverage</b> · {facts.modules} of {facts.total ?? 'unknown'} code files · {facts.skippedFiles} parser skips · {facts.unresolved} unresolved</p>}
    {f.status==='ready' && f.graph.coverage.stats && <details>
      <summary>Coverage and analysis details</summary>
      <p>Analyzed {f.graph.repository.analyzedAt} · {f.graph.coverage.stats.importsAnalyzed} import statements · {f.graph.coverage.stats.externalImports} external imports</p>
      {Object.entries(f.graph.coverage.stats.filesSkippedByReason).map(([why,n])=><p key={why}>{why} · {n}</p>)}
    </details>}
    <table>
      <caption>Sampled history · bars show module count</caption>
      <thead><tr><th>Revision</th><th>Files</th><th>Edges</th><th>Cycles</th></tr></thead>
      <tbody>{frames.map((frame,i)=>{
        const t = trend[i]
        return <tr key={i} aria-current={i===at?'step':undefined}>
          <td><button className="tm-path" title={revisionOf(frame)} onClick={()=>visit(i)}>{i+1} · {revisionOf(frame).slice(0,10)}</button></td>
          {t ? <><td><span style={{width:100*t.modules/max+'%'}} />{t.modules}</td><td>{t.edges}</td><td>{t.cycles.length}</td></>
            : <td colSpan={3}>Gap</td>}
        </tr>
      })}</tbody>
    </table>
    <p>{limitations}</p>
    <button onClick={()=>{
      try {
        downloadSummary(series)
        announce('JSON download requested.')
      } catch {
        announce('Could not export this history.')
      }
    }}>Export summary · JSON</button>
    <p role="status">{message || 'Includes revisions, relative paths and import evidence. Review before sharing.'}</p>
    <h3>{diff?'Changes since '+revisionOf(frames[at-1]).slice(0,12):at===0 && facts?'Baseline sample':'No comparison across a gap'}</h3>
    {diff && <>
      <div className="tm-totals">
        <span>Modules <b>+{diff.nodes.added.length} −{diff.nodes.removed.length}</b></span>
        <span>Edges <b>+{diff.edges.added.length} −{diff.edges.removed.length}</b></span>
        <span>Cycles <b>+{diff.cycles.introduced.length} −{diff.cycles.broken.length}</b></span>
      </div>
      <p>Importer → dependency. Select a file to focus it in the corresponding sample. Removed paths open the earlier map. The map marks additions in green.</p>
      {(['added','removed'] as const).map(kind=>{
        const i = kind==='added' ? at : at-1
        const cycles = kind==='added' ? diff.cycles.introduced : diff.cycles.broken
        return <div key={kind}>
          <Rows title={'Modules '+kind} items={diff.nodes[kind]} row={n=>file(n.path,i)} />
          <Rows title={'Dependencies '+kind} items={diff.edges[kind]} row={edge=>
            <>{file(edge.source,i)} → {file(edge.target,i)} · {edge.relationType}
              <div>{edge.evidence.slice(0,5).map((e,j)=><code key={j}>{e.origin} · {e.file}{e.line ? ':'+e.line : ' (line unknown)'} </code>)}
              {edge.evidence.length>5 && ' + '+(edge.evidence.length-5)+' more'}</div></>} />
          <Rows title={'Cycle groups '+kind} items={cycles} row={c=>
            <>{c.members.join(', ')}{c.overlapping.length>0 && ' · membership changed'}</>} />
        </div>
      })}
      <Rows title="Content changed (blob IDs)" items={diff.nodes.modified} row={n=>file(n.path,at)} />
      {diff.nodes.contentComparison.notComparable>0 && <p>Content unavailable for {diff.nodes.contentComparison.notComparable} shared paths.</p>}
    </>}
    <Rows title="Current cycle witnesses" items={facts?.cycles ?? []} row={c=>
      <>{file(c.path[0].source,at)}{c.path.map(e=>' → '+e.target).join('')}</>} />
    <p>A cycle is a strongly connected group including self-imports. A membership change can end one group and start another.</p>
  </dialog>
}
