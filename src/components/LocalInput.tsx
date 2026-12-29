import { useRef, useState, type RefObject } from 'react'
import type { AnalysisApi } from '../state/analysis'
import { MAX_ENTRIES } from '../ingest/local/paths'
import { LOCAL_FILES } from '../ingest/local/read'
import './local.css'

export function LocalInput({api,zip}:{api:AnalysisApi;zip:RefObject<HTMLInputElement | null>}) {
  const folder = useRef<HTMLInputElement>(null)
  const [exclude,setExclude] = useState('')
  const busy = api.analysis.kind==='loading'
  const supported = 'webkitdirectory' in document.createElement('input')
  return <section className="local-survey" aria-label="Local analysis"
    onDragOver={e=>e.preventDefault()}
    onDrop={e=>{
      e.preventDefault()
      if (!busy) {
        const items = e.dataTransfer.items
        api.local({kind:'drop',entry:items.length===1 ? items[0].webkitGetAsEntry?.()??null : null},exclude)
      }
    }}>
    <div className="local-actions">
      <span className="field-label">On this device</span>
      <button type="button" disabled={busy||!supported} onClick={()=>folder.current?.click()}>Choose folder</button>
      <button type="button" disabled={busy} onClick={()=>zip.current?.click()}>Open ZIP</button>
      {api.analysis.kind==='loading' && api.analysis.mode==='local' &&
        <button type="button" onClick={api.exit} data-testid="local-stop">Stop</button>}
    </div>
    <input hidden type="file" aria-label="Choose local source folder" ref={folder} data-testid="local-folder" multiple {...{webkitdirectory:''}}
      onChange={e=>{
        const list=e.target.files
        if (list?.length) api.local({kind:'folder',files:Array.from({length:Math.min(list.length,MAX_ENTRIES+1)},(_,i)=>({
          path:list[i].webkitRelativePath,file:list[i],
        }))},exclude)
        e.target.value=''
      }}/>
    <input hidden type="file" aria-label="Choose local ZIP archive" ref={zip} data-testid="local-zip" accept=".zip" onChange={e=>{
      const file=e.target.files?.[0]
      if (file) api.local({kind:'ZIP',file},exclude)
      e.target.value=''
    }}/>
    <p>{supported ? 'Or drop a folder or ZIP here.' : 'Folder selection unavailable. Use ZIP.'} No upload or cache. Up to {LOCAL_FILES} files · 6 MiB.</p>
    <details>
      <summary>Exclusions and limits</summary>
      <label>Skip exact paths or folders, separated by commas
        <input value={exclude} onChange={e=>setExclude(e.target.value)} placeholder="tests, src/generated" maxLength={512} disabled={busy}/>
      </label>
      <p>Case-sensitive, relative to the selected root. 256 KiB per file, 12,000 entries, 16 MiB ZIP, 25,000 import records, 30 seconds. Plain ZIP only. If drop or inflation is unavailable, use the folder picker.</p>
    </details>
  </section>
}
