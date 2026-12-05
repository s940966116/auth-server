import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const CONTAINER = 'auth-server-postgres-1'
const VOLUME = 'auth-server_postgres-data'
const IMAGE = 'postgres:17'
const INIT_SQL = fileURLToPath(new URL('../docker/init.sql', import.meta.url))
const READY_TIMEOUT_MS = 60_000

function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function containerState(): string | null {
  try {
    return docker(['inspect', '--format', '{{.State.Status}}', CONTAINER])
  } catch {
    return null
  }
}

function healthStatus(): string {
  return docker(['inspect', '--format', '{{if .State.Health}}{{.State.Health.Status}}{{end}}', CONTAINER])
}

async function waitUntilHealthy(): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (healthStatus() === 'healthy') return true
    await sleep(1000)
  }
  return false
}

async function up(): Promise<number> {
  const state = containerState()
  if (state === null) {
    docker([
      'run', '-d',
      '--name', CONTAINER,
      '-e', 'POSTGRES_USER=star',
      '-e', 'POSTGRES_PASSWORD=star',
      '-e', 'POSTGRES_DB=star_auth',
      '-p', '5432:5432',
      '-v', `${VOLUME}:/var/lib/postgresql/data`,
      '-v', `${INIT_SQL}:/docker-entrypoint-initdb.d/init.sql:ro`,
      '--health-cmd', 'pg_isready -U star -d star_auth',
      '--health-interval', '2s',
      '--health-timeout', '5s',
      '--health-retries', '15',
      IMAGE,
    ])
  } else if (state !== 'running') {
    docker(['start', CONTAINER])
  }
  if (!(await waitUntilHealthy())) {
    console.error(`${CONTAINER} did not become healthy within ${READY_TIMEOUT_MS / 1000}s`)
    return 1
  }
  console.log(`${CONTAINER} is ready on port 5432`)
  return 0
}

function down(): number {
  if (containerState() === null) {
    console.log(`${CONTAINER} does not exist`)
    return 0
  }
  docker(['rm', '-f', CONTAINER])
  console.log(`${CONTAINER} removed (volume ${VOLUME} kept)`)
  return 0
}

const command = process.argv[2]
if (command === 'up') {
  process.exitCode = await up()
} else if (command === 'down') {
  process.exitCode = down()
} else {
  console.error('Usage: tsx scripts/db.ts <up|down>')
  process.exitCode = 1
}
