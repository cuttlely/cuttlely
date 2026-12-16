// A disposable GitHub runner exercises the public npm package + matching registry image.
// Never attach to an existing container or volume. Keep setup codes, cookies and logs private.
import { randomBytes } from 'node:crypto'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { request, setupCodeFromLogs } from './smoke-server.mjs'

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const base = 'http://127.0.0.1:43117/api/v1'
const cwd = mkdtempSync(join(tmpdir(), 'cuttlely-launch-'))

function run(command, ...args) {
    const result = spawnSync(command, args, { encoding: 'utf8', cwd, timeout: 600000, maxBuffer: 4 * 1024 * 1024 })
    if (result.status !== 0)
        throw new Error(
            `${command} ${args.at(-1)} failed (exit ${result.status}, ${
                result.signal || result.error?.code || 'check the runner and registry'
            }).`
        )
    return result.stdout + result.stderr
}
const cli = (...args) => run('npx', '--yes', `cuttlely@${version}`, ...args)
const docker = (...args) => run('docker', ...args).trim()
async function api(route, body, cookie) {
    const res = await request(base + route, { method: body ? 'POST' : 'GET', body, cookie })
    if (res.status !== 200) throw new Error(`${route} returned HTTP ${res.status}`)
    return res
}
async function verifyStart() {
    cli('start', '--no-open')
    for (const path of ['/ping/live', '/ping']) {
        if ((await api(path)).text !== 'pong') throw new Error(`Unexpected response at ${path}`)
    }
    const image = docker('inspect', '--format', '{{.Config.Image}}', 'cuttlely')
    if (image !== `ghcr.io/cuttlely/cuttlely:${version}` || JSON.parse((await api('/version')).text).version !== version)
        throw new Error('Running image or server version does not match the package.')
    console.log('Healthy', image, docker('image', 'inspect', '--format', '{{index .RepoDigests 0}}', image))
}
async function verifyOwner(login) {
    const { cookie } = await api('/auth/login', login)
    if (!cookie) throw new Error('Owner sign-in did not issue a session.')
    const { demos } = JSON.parse((await api('/demo', undefined, cookie)).text)
    if (demos?.['customer-care'] !== null) throw new Error('Expected the customer care starter on a clean server.')
}
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Requires a GitHub-hosted disposable runner and a stable release.')
if (docker('ps', '-a', '--filter', 'name=^/cuttlely$', '-q') || docker('volume', 'ls', '--filter', 'name=^cuttlely-data$', '-q'))
    throw new Error('Expected an unused Docker host.')
const login = { email: 'first-owner@example.com', password: randomBytes(24).toString('hex') + 'Ab3!' }
if (!cli('--version').includes(version)) throw new Error('Unexpected npm launcher version.')
await verifyStart()
const setupCode = setupCodeFromLogs(cli('logs'))
if (!setupCode) throw new Error('No first-owner setup link in launcher logs.')
await api('/account/register', { user: { name: 'Fresh install', email: login.email, credential: login.password }, setupCode })
await verifyOwner(login)
console.log('Owner created and signed in. Customer care starter available.')
cli('stop')
if (docker('inspect', '--format', '{{.State.Running}}', 'cuttlely') !== 'false') throw new Error('Container did not stop.')
await verifyStart()
await verifyOwner(login)
console.log('The original owner signed in again after stop and restart.')
cli('stop')
