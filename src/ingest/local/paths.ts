export const MAX_ENTRIES = 12000
export const MAX_ARCHIVE = 16 * 1024 * 1024
export const TIMEOUT = 30000

export function safePath(raw: string) {
  const path = raw.normalize('NFC')
  if (path.length > 512 || /[\\:*?"<>|\p{Cc}\p{Cf}]/u.test(path) ||
      path.split('/').some(part => !part || part.length > 255 || /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) {
    throw Error('Unsafe or ambiguous relative path. Check folder and file names.')
  }
  return path
}

export function normalizeEntries<T extends {path: string; directory?: boolean}>(entries: T[], zip: boolean) {
  if (entries.length > MAX_ENTRIES) throw Error('More than 12,000 entries. Choose a smaller folder.')
  const names = new Set<string>()
  const files = new Set<string>()
  const normalized = entries.map(entry => {
    const path = safePath(entry.path)
    const key = path.toLowerCase()
    if (names.has(key)) throw Error('Duplicate path, including case or Unicode variants.')
    names.add(key)
    if (!entry.directory) files.add(key)
    if (zip && !entry.directory && /\.(zip|tar|tgz|gz|bz2|xz|rar|7z|jar|war|whl|npz|zst)$/i.test(path)) {
      throw Error('Nested archives are unsupported.')
    }
    return { ...entry, path, original:path }
  })
  for (const key of names) {
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i+1)) {
      if (files.has(key.slice(0,i))) throw Error('A file also names a directory.')
    }
  }
  const list = normalized.filter(entry => !entry.directory)
  const root = list[0]?.path.split('/')[0] ?? ''
  if (root && list.every(e => e.path.startsWith(root + '/'))) {
    for (const e of list) e.path = e.path.slice(root.length + 1)
  }
  return list.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}
