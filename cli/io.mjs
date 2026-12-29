import { constants, closeSync, fstatSync, lstatSync, opendirSync, openSync, readSync, writeFileSync } from 'node:fs'
import { resolve, dirname, join, parse } from 'node:path'
import { MAX_ENTRIES, safePath, isLikelyVendored } from './generated/engine.mjs'

export class InputError extends Error {}
export class Limit extends Error {}
export function check(ok, message) {
  if (!ok) throw new InputError(message)
}

export function relativeName(value) {
  try { return safePath(value) } catch { throw new InputError('Use safe relative names with forward slashes.') }
}

// Reject junctions and symlinks at every existing level, including output parents.
export function location(value, output = false) {
  check(value && !/[\p{Cc}\p{Cf}]/u.test(value) && !/^[/\\]{2}/.test(value), 'Expected a local path.')
  const path = resolve(value)
  const root = parse(path).root
  const tail = path.slice(root.length)
  check(!tail.includes(':') && !tail.split(/[/\\]/).some(p=>/^\.git[ .]*$/i.test(p)), 'Unsafe file location.')
  if (output) relativeName(parse(path).base)
  for (let p = output ? dirname(path) : path; p !== root; p = dirname(p)) {
    check(!lstatSync(p).isSymbolicLink(), 'Links are unsupported in file locations.')
  }
  return path
}

function bytes(path, size) {
  const fd = openSync(location(path), constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && stat.size === size, 'Expected an unchanged regular file.')
    const buffer = Buffer.alloc(size)
    for (let i = 0; i < size;) {
      const n = readSync(fd,buffer,i,size-i,i)
      check(n, 'File changed while reading.')
      i += n
    }
    return buffer
  } finally { closeSync(fd) }
}

export function rulesText(path, cap) {
  const stat = lstatSync(location(path))
  check(stat.isFile() && stat.size <= cap, 'Rules must be a regular JSON file up to 16 KiB.')
  try { return new TextDecoder('utf8',{fatal:true}).decode(bytes(path,stat.size)) }
  catch { throw new InputError('Cannot read UTF-8 rules.') }
}

export function folder(root) {
  check(lstatSync(root).isDirectory(), 'Expected a folder.')
  const entries = [], skipped = {}
  function skip(key) { skipped[key] = (skipped[key] ?? 0)+1 }
  let count = 0
  function visit(dir, prefix) {
    const stream = opendirSync(dir,{encoding:'buffer'})
    try {
      for (let item; (item = stream.readSync());) {
        if (++count > MAX_ENTRIES) throw new Limit()
        const name = new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(item.name)
        const path = prefix+name
        relativeName(path)
        const disk = join(dir,name)
        const stat = lstatSync(disk)
        if (stat.isDirectory()) {
          if (isLikelyVendored(path.toLowerCase()+'/') || /^(\.git|\.svn|\.hg|\.cache|\.ssh|\.aws|target|\.env.*|secrets?|credentials?)$/i.test(name)) skip('pruned directory')
          else visit(disk,path+'/')
        } else if (!stat.isFile() || stat.nlink > 1) skip('link or special file')
        else entries.push({path,file:{size:stat.size,arrayBuffer:async()=>bytes(disk,stat.size).buffer}})
      }
    } finally { stream.closeSync() }
  }
  visit(root,'')
  return {entries,skipped}
}

export function output(out, value) {
  if (Buffer.byteLength(value)>64*1024*1024) throw new Limit()
  if (out) writeFileSync(location(out,true),value,{flag:'wx',mode:0o600})
  else process.stdout.write(value)
}
