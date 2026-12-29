// A Windows named pipe identifies this checkout without a PID file or a public stop endpoint.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
process.chdir(root)
const id = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 24)
const pipe = '\\\\.\\pipe\\changescope-' + id
const action = process.argv[2]
let app
let stopping = false

function installIfNeeded() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const ready = Object.keys({...pkg.dependencies, ...pkg.devDependencies}).every(name => {
    const dir = 'node_modules/' + name
    try {
      return JSON.parse(readFileSync(dir + '/package.json', 'utf8')).version === lock.packages[dir].version
    } catch { return false }
  })
  if (ready && existsSync('node_modules/vite/dist/node/index.js')) return
  console.log('Installing ChangeScope dependencies. The first start may take a few minutes.')
  execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd ci --include=dev --prefer-offline --no-audit --no-fund'], {stdio:'inherit'})
}

function send(command) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(pipe)
    socket.once('connect', () => socket.write(command))
    socket.on('data', data => console.log(data.toString()))
    socket.once('end', resolve)
    socket.once('error', error => {
      if (error.code === 'ENOENT' && command === 'stop') {
        console.log('ChangeScope is already stopped.')
        resolve()
      } else reject(error)
    })
  })
}

const control = createServer(socket => {
  socket.on('error', () => socket.destroy())
  socket.setTimeout(15000, () => socket.destroy())
  socket.once('data', async data => {
    if (data.toString() === 'stop') {
      await shutdown()
      socket.end('ChangeScope stopped.')
    } else if (data.toString() === 'start' && app && !stopping) {
      app.openBrowser()
      socket.end('Reopening ChangeScope.')
    } else socket.end('ChangeScope is starting or stopping.')
  })
})

async function shutdown() {
  if (stopping) return
  stopping = true
  if (control.listening) control.close()
  await app?.close()
}

async function main() {
  if (action === 'stop') return send('stop')
  if (action !== 'start' || process.platform !== 'win32') throw new Error('Use Start.bat or Stop.bat on Windows.')
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 12)) throw new Error('Please install Node.js 24 with npm from https://nodejs.org/.')

  // Reserve the pipe before installing so two clicks cannot run npm ci together.
  try {
    await new Promise((resolve, reject) => {
      control.once('error', reject)
      control.listen(pipe, resolve)
    })
  } catch (error) {
    if (error.code === 'EADDRINUSE') return send('start')
    throw error
  }
  console.log('Starting ChangeScope...')
  installIfNeeded()
  const {createServer: vite} = await import('vite')
  if (stopping) return
  const server = await vite({root, server:{host:'localhost', port:5173, strictPort:false, open:false}})
  if (stopping) return server.close()
  await server.listen()
  if (stopping) return server.close()
  app = server
  console.log('ChangeScope is ready at ' + app.resolvedUrls.local[0])
  console.log('Keep this window open. Double-click Stop.bat or press Ctrl+C here when finished.')
  process.once('SIGINT', shutdown)
  app.openBrowser()
}

main().catch(async error => {
  console.error('ChangeScope could not ' + action + '. ' + error.message)
  await shutdown()
  process.exitCode = 1
})
