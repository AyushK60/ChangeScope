import { buildLocal } from './build'
import { MAX_ENTRIES, TIMEOUT } from './paths'
import type { Input, FolderFile, Progress } from './read'

export type LocalRequest = Input | {kind:'drop'; entry:FileSystemEntry | null}

async function dropped(entry:FileSystemEntry|null, signal:AbortSignal):Promise<Input> {
  if (!entry) throw Error('Drop one directory or ZIP. If unavailable, use the picker.')
  const files:FolderFile[] = []
  const queue = [entry]
  for (const item of queue) {
    signal.throwIfAborted()
    if (item.isFile) {
      const file = await new Promise<File>((ok,fail)=>(item as FileSystemFileEntry).file(ok,fail))
      if (item===entry) return {kind:'ZIP',file}
      files.push({path:item.fullPath.slice(1),file})
    } else if (item.isDirectory) {
      const reader = (item as FileSystemDirectoryEntry).createReader()
      for (;;) {
        signal.throwIfAborted()
        const batch = await new Promise<FileSystemEntry[]>((ok,fail)=>reader.readEntries(ok,fail))
        if (!batch.length) break
        if (queue.length+batch.length>MAX_ENTRIES+1) throw Error('Too many directory entries.')
        queue.push(...batch)
      }
    } else throw Error('Unsupported dropped entry.')
  }
  return {kind:'folder',files}
}

export async function runLocal(request:LocalRequest, exclusions:string, id:number, signal:AbortSignal, progress:Progress) {
  const timer = new AbortController()
  const stop = () => timer.abort(signal.reason)
  signal.addEventListener('abort',stop,{once:true})
  const timeout = setTimeout(()=>timer.abort(Error('Local analysis timed out. Choose a smaller folder.')),TIMEOUT)
  let worker:Worker|undefined
  try {
    return await new Promise<ReturnType<typeof buildLocal>>((resolve,reject)=>{
      timer.signal.onabort = ()=>reject(timer.signal.reason)
      const prepare = async ()=>{
        const input = request.kind==='drop' ? await dropped(request.entry,timer.signal) : request
        timer.signal.throwIfAborted()
        if (input.kind==='folder' && input.files.length>MAX_ENTRIES) throw Error('Too many files. Choose a smaller folder.')
        worker = new Worker(new URL('./reader.worker.ts',import.meta.url),{type:'module'})
        worker.onerror = worker.onmessageerror = ()=>reject(Error('Local worker unavailable. Check browser support and retry.'))
        worker.onmessage = ({data})=>{
          if (id!==data.id || timer.signal.aborted) return
          if (data.error) reject(Error(data.error))
          else if (data.selection) {
            progress('Building local graph…',0,null)
            try { resolve(buildLocal(data.selection)) } catch { reject(Error('Could not build this graph.')) }
          } else progress(data.message,data.done,data.total)
        }
        worker.postMessage({id,input,exclusions})
      }
      void prepare().catch(reject)
    })
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort',stop)
    worker?.terminate()
  }
}
