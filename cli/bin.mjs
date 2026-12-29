#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'

if (!existsSync(new URL('./generated/engine.mjs',import.meta.url))) {
  console.error('Run npm run build:cli in the trusted ChangeScope checkout first.')
  process.exitCode = 3
} else {
  const run = spawnSync(process.execPath,['--max-old-space-size=512',fileURLToPath(new URL('./main.mjs',import.meta.url)),...process.argv.slice(2)],
    {timeout:120000,killSignal:'SIGKILL',stdio:['ignore','inherit','pipe'],windowsHide:true})
  if (run.status === null || run.status > 3) {
    console.error('Analysis stopped. Check time and memory limits or narrow the input.')
    process.exitCode = 3
  } else {
    if (run.stderr.length) process.stderr.write(run.stderr)
    process.exitCode = run.status
  }
}
