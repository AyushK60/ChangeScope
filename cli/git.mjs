import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { lstatSync } from 'node:fs'
import { check, relativeName, Limit, output } from './io.mjs'
import { MAX_ENTRIES, MAX_HISTORY_BYTES, MAX_HISTORY_FRAMES, history,
  validateHistory, HistoryLimitError, HistoryError } from './generated/engine.mjs'

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
class Unavailable extends Error {}

export function repository(root,analyze) {
  check(lstatSync(join(root,'.git')).isDirectory(),'Use a normal local Git checkout root.')
  const env = {PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
    GIT_ALLOW_PROTOCOL:'', GIT_TERMINAL_PROMPT:'0', GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1'}
  function run(args,input,maxBuffer=8192) {
    const p = spawnSync('git',['--no-replace-objects','--no-lazy-fetch','-C',root,
      '-c','core.fsmonitor=false','-c','core.hooksPath=','-c','log.showSignature=false',...args],
      {cwd:new URL(".",import.meta.url),env,input,maxBuffer,timeout:15000,windowsHide:true})
    if (p.error?.code==='ENOBUFS') throw new Limit()
    if (p.error) throw p.error
    if (p.status!==0) throw new Unavailable()
    return p.stdout
  }
  const text = (...args)=>run(args).toString().trim()
  const width = text('rev-parse','--show-object-format')==='sha256'?64:40
  function resolve(ref,allowMissing=false) {
    check(/^[a-zA-Z0-9_][a-zA-Z0-9_./~^-]{0,255}$/.test(ref) && !ref.includes('..'),'Use a local branch, tag or commit.')
    try {
      const id = text('rev-parse','--verify','--end-of-options',ref+'^{commit}')
      check(oid.test(id) && id.length===width,'Expected a commit.')
      return id
    } catch (e) {
      if (!(e instanceof Unavailable)) throw e
      if (allowMissing && oid.test(ref) && ref.length===width) {
        try { text('cat-file','-t',ref) }
        catch (error) { if (error instanceof Unavailable) return ref; throw error }
      }
      check(false,'Unknown revision. Check local refs and shallow history.')
    }
  }

  // readLocal requests up to eight selected files at a time. Only those blobs enter memory.
  const cache = new Map()
  let cached = 0
  let pending = []
  function flush() {
    const batch = pending
    pending = []
    try {
      const data = run(['cat-file','--batch'],batch.map(b=>b.sha+'\n').join(''),3*1024*1024)
      let offset = 0
      for (const b of batch) {
        const end = data.indexOf(10,offset)
        if (end<0 || data.toString('ascii',offset,end)!==b.sha+' blob '+b.size) throw new Unavailable()
        offset = end+1+b.size
        if (data[offset]!==10) throw new Unavailable()
        const bytes = Buffer.from(data.subarray(end+1,offset++))
        if (cached+b.size <= 12*1024*1024 && cache.size<10000) {
          cache.set(b.sha,bytes)
          cached += b.size
        }
        b.done(bytes)
      }
    } catch (e) { for (const b of batch) b.fail(e) }
  }
  async function snapshot(id) {
    const data = run(['ls-tree','-rlz','--full-tree',id],undefined,12*1024*1024)
    const entries = [], skipped = {}
    let count = 0
    const decoder = new TextDecoder('utf8',{fatal:true,ignoreBOM:true})
    for (let i=0;i<data.length;) {
      if (++count>MAX_ENTRIES) throw new Limit()
      const end = data.indexOf(0,i)
      if (end<0) throw new Unavailable()
      const row = decoder.decode(data.subarray(i,end))
      i = end+1
      const tab = row.indexOf('\t')
      const [mode,type,sha,length] = row.slice(0,tab).split(/\s+/)
      const path = row.slice(tab+1)
      relativeName(path)
      if (mode==='120000' || mode==='160000') {
        const key = mode==='120000'?'symbolic link':'submodule'
        skipped[key]=(skipped[key]??0)+1
        continue
      }
      const size = Number(length)
      if (type!=='blob' || !oid.test(sha) || !/^100(644|755)$/.test(mode) || !Number.isSafeInteger(size) || size<0) throw new Unavailable()
      const arrayBuffer = ()=>cache.get(sha) ?? new Promise((done,fail)=>{
        if (!pending.length) queueMicrotask(flush)
        pending.push({sha,size,done,fail})
      })
      entries.push({path,sha,file:{size,arrayBuffer}})
    }
    return analyze({entries,skipped},id)
  }

  async function writeHistory(refs,last,label,out) {
    check(last ? !refs.length && /^([1-9]|1[0-9]|20)$/.test(last) : refs.length && refs.length<=MAX_HISTORY_FRAMES,
      'Choose --last 1..20 or 1..20 ordered revisions.')
    const ids = last ? text('rev-list','--first-parent','--max-count='+last,resolve('HEAD')).split('\n').reverse()
      : refs.map(ref=>resolve(ref,true))
    check(ids.every(id=>oid.test(id)) && new Set(ids).size===ids.length,'Expected distinct commit IDs.')
    if (ids.length<Number(last)) console.error('Fewer local commits available than requested. Check clone depth.')
    const bundle = history(label,[])
    // Validate metadata even when every selected commit is unavailable.
    try {
      validateHistory(history(label,[{revision:ids[0],committedAt:null,status:'missing',reason:'unavailable'}]))
    } catch (e) {
      if (e instanceof HistoryError) check(false,'Choose a history-compatible repository label.')
      throw e
    }
    let remaining = MAX_HISTORY_BYTES-Buffer.byteLength(JSON.stringify(bundle))-1
    for (const revision of ids) {
      let committedAt = null, frame
      try {
        const stamp = text('log','-1','--no-show-signature','--format=%ct',revision)
        if (/^-?\d+$/.test(stamp) && Number.isFinite(new Date(Number(stamp)*1000).getTime()))
          committedAt = new Date(Number(stamp)*1000).toISOString()
        frame = {revision,committedAt,status:'ready',graph:await snapshot(revision)}
        const encoded = JSON.stringify(frame)
        if (Buffer.byteLength(encoded)>remaining-512*(ids.length-bundle.frames.length)) throw new Limit('History byte budget reached.')
        // Check exactly what the browser sees, including omitted optional properties.
        validateHistory(history(label,[JSON.parse(encoded)]))
      } catch (e) {
        const limit = e instanceof HistoryLimitError || e instanceof Limit || e.message.startsWith('More than')
        if (e instanceof HistoryError && !limit) check(false,'Snapshot incompatible with history v1. '+e.message)
        if (!limit && !(e instanceof Unavailable) && !e.message.startsWith('No readable')) throw e
        if (limit) console.error(revision+': '+(e instanceof HistoryLimitError ? e.message : 'Resource or history byte limit reached.'))
        frame = {revision,committedAt,status:'missing',reason:limit?'limit':'unavailable'}
      }
      remaining -= Buffer.byteLength(JSON.stringify(frame))+1
      bundle.frames.push(frame)
    }
    const missing = bundle.frames.filter(f=>f.status==='missing').length
    const json = JSON.stringify(bundle)+'\n'
    if (Buffer.byteLength(json)>MAX_HISTORY_BYTES) throw new Limit()
    output(out,json)
    console.error(ids.length+' history frames written, '+missing+' missing.')
    if (missing) process.exitCode=3
  }
  return {resolve:ref=>resolve(ref),snapshot,writeHistory}
}
