import { useEffect, useRef, useState } from 'react'
import { createGitHubClientOptions, GitHubRateLimitError } from '../ingest/github'
import { coreQuota, type Quota } from '../ingest/quota'

// Remember only anonymous numbers across explorer navigation, never a credential.
let anonymous: Quota | null = null

export function useQuota(credential: string) {
  const [value, setValue] = useState<Quota | null>(() => anonymous)
  const [now, setNow] = useState(Date.now)
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const until = value?.retry ?? value?.reset
  const seconds = until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0
  const active = seconds > 0
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active])

  function switchAccount(next: string) {
    generation.current++
    setChecking(false)
    setFailed(false)
    setNow(Date.now())
    setValue(next.trim() ? null : anonymous)
  }

  function observer() {
    const id = ++generation.current
    setFailed(false)
    const isPublic = !credential
    return (quota: Quota) => {
      if (generation.current !== id) return
      if (isPublic) anonymous = quota
      setNow(Date.now())
      setValue(quota)
    }
  }

  async function check() {
    const update = observer()
    const id = generation.current
    setChecking(true)
    try {
      const {fetchJson} = createGitHubClientOptions(credential, undefined, update)
      const {data} = await fetchJson('/rate_limit')
      update(coreQuota(data))
    } catch (error) {
      if (generation.current === id && !(error instanceof GitHubRateLimitError)) setFailed(true)
    } finally {
      if (generation.current === id) setChecking(false)
    }
  }

  const blocked = (!!value?.retry || value?.remaining === 0) && active
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  const count = value?.remaining == null ? 'GitHub quota unknown'
    : value.remaining + (value.limit ? ' / ' + value.limit : '') + ' requests left'
  const label = checking ? 'Checking GitHub…' : failed ? 'Quota unavailable'
    : until && !active ? 'Check quota again'
    : blocked ? (value?.remaining === 0 ? '0 left · ' : '') + 'Retry in ' + clock
    : count + (active ? ' · reset in ' + clock : '')
  return {label, checking, blocked, check, observer, switchAccount}
}
