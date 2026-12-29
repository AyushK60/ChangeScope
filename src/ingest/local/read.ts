import { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_TOTAL_BYTES, isLikelyVendored } from '../ingest'
import { isCodePath } from '../resolver'
import { openArchive } from './archive'
import { MAX_ARCHIVE, normalizeEntries, safePath } from './paths'

export const LOCAL_FILES = 3000
export type FolderFile = {path:string; file:File}
export type Input = {kind:'folder'; files:FolderFile[]} | {kind:'ZIP'; file:File}
export type Progress = (message:string,done:number,total:number|null)=>void

export async function readLocal(input: Input, exclusions: string, progress: Progress) {
  const ignored = exclusions.split(',').map(s=>s.trim()).filter(Boolean).map(s=>safePath(s.replace(/\/$/,'')))
  if (input.kind==='ZIP' && input.file.size>MAX_ARCHIVE) throw Error('ZIP exceeds 16 MiB.')
  const entries = input.kind==='ZIP' ? openArchive(await input.file.arrayBuffer()) :
    normalizeEntries(input.files,false).map(({path,file,original})=>({
      path,original,size:file.size,read:async()=>new Uint8Array(await file.arrayBuffer()),
    }))
  const files = new Map<string,string>()
  const manifests = new Map<string,string>()
  const skipped:Record<string,number> = {}
  const skip = (reason:string) => { skipped[reason]=(skipped[reason]??0)+1 }
  let total = 0, used = 0
  const decoder = new TextDecoder('utf-8',{fatal:true})
  // Resolution context takes priority over sources within the same byte budget.
  const manifest = (path:string)=>path==='tsconfig.json'||path==='package.json'
  entries.sort((a,b)=>Number(manifest(b.path))-Number(manifest(a.path)))
  // Reserve known sizes before launching at most eight reads. ZIP reads
  // additionally enforce the reservation against every emitted chunk.
  const batch:typeof entries = []
  async function flush() {
    const chunks = await Promise.all(batch.map(entry=>entry.read(entry.size)))
    for (const [i,bytes] of chunks.entries()) {
      const {path,size} = batch[i]
      if (bytes.length!==size) throw Error('File size changed during analysis.')
      if (bytes.some(b=>b<9 || (b>13 && b<32) || b===127)) { skip('binary'); continue }
      try {
        const text = decoder.decode(bytes)
        if (manifest(path)) manifests.set(path,text)
        else files.set(path,text)
      } catch { skip('invalid UTF-8') }
    }
    batch.length = 0
  }
  for (const [i,entry] of entries.entries()) {
    if (i%32===0) progress('Reading local '+input.kind+'…',i,entries.length)
    const {path,size} = entry
    const code = isCodePath(path)
    if (code) total++
    if (!code && !manifest(path)) { skip('unsupported file'); continue }
    if (isLikelyVendored(entry.original.toLowerCase()) ||
      /(^|\/)(\.git|\.hg|\.svn|\.cache|target|\.ssh|\.aws|\.env[^/]*|secrets?|credentials?|id_rsa|private[-_]?key)([./]|$)/i.test(entry.original)) {
      skip('ignored by policy'); continue
    }
    if (ignored.some(p=>path===p || path.startsWith(p+'/'))) { skip('user exclusion'); continue }
    if (size>DEFAULT_MAX_FILE_BYTES) { skip('per-file cap'); continue }
    if (code && files.size>=LOCAL_FILES) { skip('file count cap'); continue }
    const remaining = DEFAULT_MAX_TOTAL_BYTES-used
    if (size>remaining) { skip('total byte cap'); continue }
    used += size
    batch.push(entry)
    if (batch.length===8 || files.size+batch.length>=LOCAL_FILES) await flush()
  }
  await flush()
  if (!files.size) throw Error('No readable JS, TS or Python files within limits. Check exclusions and UTF-8 encoding.')
  return {kind:input.kind,files,total,skipped,used,packageJsonText:manifests.get('package.json')??null,tsconfigText:manifests.get('tsconfig.json')??null}
}

export type Selection = Awaited<ReturnType<typeof readLocal>>
