import { MAX_ARCHIVE, MAX_ENTRIES, normalizeEntries } from './paths'

function check(ok: boolean): asserts ok {
  if (!ok) throw Error('Invalid or unsupported ZIP. Use a plain, unencrypted ZIP without links or ZIP64, or choose a folder.')
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i=0; i<8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

// Only single-disk ZIP32 with known sizes. Require complete, contiguous records.
// Skip comments but never accept fields that can override file paths or types.
export function openArchive(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const u16 = (i: number) => view.getUint16(i,true)
  const u32 = (i: number) => view.getUint32(i,true)
  const decoder = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
  function extras(start: number, end: number) {
    while (start < end) {
      check(start+4 <= end && [0x5455,0x7875,0x000a].includes(u16(start)))
      start += 4 + u16(start+2)
    }
    check(start === end)
  }
  check(bytes.length <= MAX_ARCHIVE && bytes.length >= 22)
  let end = bytes.length-22
  while (end >= Math.max(0,bytes.length-65557) && u32(end)!==0x06054b50) end--
  check(end>=0 && u32(end)===0x06054b50 && end+22+u16(end+20)===bytes.length && u32(end+4)===0)
  const count = u16(end+10)
  const central = u32(end+16)
  check(count<=MAX_ENTRIES && count===u16(end+8) && central+u32(end+12)===end)
  let pos = central
  const entries = []
  for (let i=0; i<count; i++) {
    check(pos+46<=end && u32(pos)===0x02014b50 && u16(pos+34)===0)
    const flags = u16(pos+8), method = u16(pos+10), crc = u32(pos+16)
    const compressed = u32(pos+20), size = u32(pos+24), length = u16(pos+28)
    const attr = u32(pos+38), offset = u32(pos+42)
    const next = pos+46+length+u16(pos+30)
    check(next<=end && length<=2048 && size!==0xffffffff && (flags & ~0x800)===0 &&
      (method===8 || (method===0 && compressed===size)) && (attr & 0x448)===0)
    const name = bytes.subarray(pos+46,pos+46+length)
    check(!!flags || name.every(c => c<128))
    const raw = decoder.decode(name)
    const directory = raw.endsWith('/')
    const type = attr >>> 28
    check((!type || type===(directory ? 4 : 8)) && (directory ? size===0 && compressed===0 : !(attr & 16)))
    extras(pos+46+length,next)
    check(offset+30<=central && u32(offset)===0x04034b50 && u16(offset+26)===length)
    for (let j=0; j<22; j++) check(bytes[offset+4+j]===bytes[pos+6+j])
    check(name.every((c,j)=>bytes[offset+30+j]===c))
    const start = offset+30+length+u16(offset+28)
    check(start+compressed<=central)
    extras(offset+30+length,start)
    entries.push({path:directory ? raw.slice(0,-1) : raw,directory,size,offset,start,compressed,method,crc})
    pos = next+u16(pos+32)
  }
  check(pos===end)
  let cursor = 0
  for (const e of entries.sort((a,b)=>a.offset-b.offset)) {
    check(e.offset===cursor)
    cursor = e.start+e.compressed
  }
  check(cursor===central)
  return normalizeEntries(entries,true).map(e => ({
    path:e.path, original:e.original, size:e.size,
    async read(limit: number) {
      const input = new Blob([bytes.subarray(e.start,e.start+e.compressed)]).stream()
      if (e.method && typeof DecompressionStream==='undefined') throw Error('ZIP inflation unavailable. Choose a folder.')
      const reader = (e.method ? input.pipeThrough(new DecompressionStream('deflate-raw')) : input).getReader()
      const output = new Uint8Array(Math.min(e.size,limit))
      let written = 0, crc = -1
      try {
        for (;;) {
          const {done,value} = await reader.read()
          if (done) break
          check(written+value.length<=output.length)
          output.set(value,written)
          written += value.length
          for (const byte of value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
        }
        check(written===e.size && ((~crc)>>>0)===e.crc)
        return output
      } finally {
        await reader.cancel().catch(()=>{})
      }
    },
  }))
}
