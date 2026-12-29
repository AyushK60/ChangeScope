import { it, expect } from 'vitest'
import { deflateRawSync,crc32 } from 'node:zlib'
import { openArchive } from '../ingest/local/archive'
import { normalizeEntries } from '../ingest/local/paths'
import { buildLocal } from '../ingest/local/build'
import { readLocal,LOCAL_FILES } from '../ingest/local/read'
import { createAnalysisStore } from '../state/analysisStore'

// Independent ZIP32 writer. Generate both valid and inconsistent records.
function zip(files,alter=()=>{}) {
  const body=[],dir=[]
  let offset=0
  for(const [path,text] of Object.entries(files)){
    const name=Buffer.from(path),data=Buffer.from(text),payload=deflateRawSync(data)
    const h=Buffer.alloc(30),c=Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50)
    h.writeUInt16LE(20,4)
    h.writeUInt16LE(8,8)
    h.writeUInt32LE(crc32(data),14)
    h.writeUInt32LE(payload.length,18)
    h.writeUInt32LE(data.length,22)
    h.writeUInt16LE(name.length,26)
    c.writeUInt32LE(0x02014b50)
    h.copy(c,6,4)
    c.writeUInt32LE(offset,42)
    alter(h,c)
    body.push(h,name,payload)
    dir.push(c,name)
    offset+=h.length+name.length+payload.length
  }
  const end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(body.length/3,8)
  end.writeUInt16LE(body.length/3,10)
  end.writeUInt32LE(Buffer.concat(dir).length,12)
  end.writeUInt32LE(offset,16)
  return Uint8Array.from(Buffer.concat([...body,...dir,end])).buffer
}
const folder=files=>({kind:'folder',files:Object.entries(files).map(([path,text])=>({path,file:new File([text],'x')}))})
const archive=files=>({kind:'ZIP',file:new File([zip(files)],'test.zip')})
const read=(input,exclude='')=>readLocal(input,exclude,()=>{})
const fixture={
 'repo/tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}',
 'repo/src/view/a.ts':"import { x } from '@/core'",
 'repo/src/core.ts':'export const x=1',
 'repo/pkg/__init__.py':'',
 'repo/pkg/a.py':'from .b import x',
 'repo/pkg/b.py':'x=1',
}
it('preserves directed TS aliases and Python package evidence across formats',async()=>{
 const a=buildLocal(await read(folder(fixture))).graph
 const b=buildLocal(await read(archive(fixture))).graph
 expect(a.edges).toEqual(b.edges)
 expect(a.nodes).toEqual(b.nodes)
 const pairs=a.edges.map(e=>[e.source,e.target,e.evidence[0].line])
 expect(pairs).toContainEqual(['src/view/a.ts','src/core.ts',1])
 expect(pairs).toContainEqual(['pkg/a.py','pkg/b.py',1])
 expect(pairs).not.toContainEqual(['src/core.ts','src/view/a.ts',1])
 expect(a.repository.revision).toBeNull()
})
it.each(['/a','../x','d//x','c:/a','x/./a','a\\b','a.zip','x. ','CON.js','x\u202ey'])('rejects %s',path=>{
 expect(()=>normalizeEntries([{path}],true)).toThrow()
})
it('rejects aliases, collisions and unbounded entries',()=>{
 for(const names of [['a','A'],['é','e\u0301'],['a','a/b'],Array(12001).fill('x')]){
  expect(()=>normalizeEntries(names.map(path=>({path})),true)).toThrow()
 }
})
it.each(['node_modules','.git','secrets','vendor','dist','.env'])('cannot strip policy root %s',async root=>{
 for(const make of [folder,archive])await expect(read(make({[root+'/x.ts']:'secret'}))).rejects.toThrow(/No readable/)
})
it('accounts for omitted files without interpreting binary input',async()=>{
 const input=folder({'r/a.ts':'','r/b.ts':Buffer.from([255]),'r/c.py':'\x00','r/test/a.ts':'','r/d.js':'x'.repeat(262145)})
 const s=await read(input,'test')
 expect([...s.files.keys()]).toEqual(['a.ts'])
 expect(s.skipped).toEqual({'per-file cap':1,'user exclusion':1,binary:1,'invalid UTF-8':1})
 await expect(read(folder({}))).rejects.toThrow()
 await expect(read(archive(fixture),'src,pkg')).rejects.toThrow()
})
it('caps deterministic selection and bytes',async()=>{
 const tree=Object.fromEntries(Array.from({length:LOCAL_FILES+1},(_,i)=>['r/'+i+'.ts','']))
 expect((await read(folder(tree))).skipped['file count cap']).toBe(1)
 const large=Object.fromEntries(Array.from({length:25},(_,i)=>['r/'+i+'.js','x'.repeat(262144)]))
 expect((await read(folder(large))).skipped['total byte cap']).toBe(1)
 await expect(read({kind:'ZIP',file:new File([new Uint8Array(16777217)],'x')})).rejects.toThrow(/16 MiB/)
})
it('preflights encryption, links, mismatched headers, malformed and truncated input',()=>{
 for(const alter of [(h,c)=>{h[6]=c[8]=1},(h,c)=>{c[41]=0xa0},h=>{h[8]=0},h=>{h[26]++},(h,c)=>{c[42]=99}]){
   expect(()=>openArchive(zip(fixture,alter))).toThrow()
 }
 expect(()=>openArchive(zip(fixture).slice(0,-1))).toThrow()
})
it('rejects actual overshoot and CRC mismatch even with matching declarations',async()=>{
 for(const alter of [(h,c)=>{h.writeUInt32LE(5,22);c.writeUInt32LE(5,24)},(h,c)=>{h[14]=c[16]^=1}]){
   const [file]=openArchive(zip({'x.ts':'a'.repeat(200000)},alter))
   await expect(file.read(262144)).rejects.toThrow()
 }
})
it('discards late results and progress on demo switch or stop',async()=>{
 const result=buildLocal(await read(folder(fixture)))
 let finish,signal
 const store=createAnalysisStore({storage:{length:0,key:()=>null,getItem:()=>null,setItem:()=>{throw Error('write')}},
  localReader:(_,__,___,s,p)=>new Promise(ok=>{signal=s;finish=()=>{p('late',1,1);ok(result)}})})
 for(const action of ['loadDemo','exit']){
   store.local(folder(fixture),'')
   store[action]()
   const snapshot=store.getSnapshot()
   expect(signal.aborted).toBe(true)
   finish()
   await Promise.resolve()
   expect(store.getSnapshot()).toBe(snapshot)
 }
})
