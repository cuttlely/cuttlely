import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { CliError, serverOrigin } from './remote.js'

const endpoint = '/verify/apikey/cli-session'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export const sessionProject = (command) => ['project state', 'project discover', 'project plan', 'project apply'].includes(command)
export const sessionCommand = (command) => ['login', 'logout', 'whoami'].includes(command)
const sessionError = (message) => new CliError('cli_session', message, 3)
const missing = () => sessionError('Sign in with cuttlely login --server URL or provide an approved access key.')
const unsafe = () => sessionError('Use a private home directory outside a checkout. Check the owner and permissions of ~/.cuttlely-cli.')

// A Windows mode bit does not restrict other users. Seal the file to the
// current Windows identity with DPAPI. Secret bytes never enter arguments.
function protect(data, decrypt = false) {
    if (process.platform !== 'win32') return data
    const program = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const command = [
        "$ErrorActionPreference='Stop'",
        'Add-Type -AssemblyName System.Security',
        '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
        '$r=[Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') + '($b,$null,"CurrentUser")',
        '[Console]::Write([Convert]::ToBase64String($r))'
    ].join(';')
    const result = spawnSync(program, ['-NoProfile', '-NonInteractive', '-Command', command], {
        input: Buffer.from(data).toString('base64'),
        timeout: 10000,
        windowsHide: true
    })
    if (result.status !== 0 || !result.stdout.length) throw unsafe()
    return Buffer.from(result.stdout.toString(), 'base64')
}

const privateToUser = (stat) => !process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o077))

async function ifPresent(path) {
    try {
        return await lstat(path)
    } catch (error) {
        if (error.code !== 'ENOENT') throw unsafe()
    }
}

async function store(home, create) {
    if (!isAbsolute(home)) throw unsafe()
    const base = await realpath(home)
    const dir = join(base, '.cuttlely-cli')
    const parent = await lstat(base)
    if (process.getuid && (parent.uid !== process.getuid() || parent.mode & 0o022)) throw unsafe()
    if (create)
        await mkdir(dir, { mode: 0o700 }).catch((error) => {
            if (error.code !== 'EEXIST') throw unsafe()
        })
    const stat = await ifPresent(dir)
    if (!stat) return {}
    if (!stat.isDirectory() || !privateToUser(stat)) throw unsafe()
    for (let folder = dir; ; folder = dirname(folder)) {
        const inGit = await ifPresent(join(folder, '.git'))
        if (inGit && (!inGit.isDirectory() || (await ifPresent(join(folder, '.git', 'HEAD'))))) throw unsafe()
        if (folder === dirname(folder)) break
    }
    const path = join(dir, 'session.json')
    const file = await ifPresent(path)
    if (!file) return { path }
    if (!file.isFile() || file.nlink !== 1 || !privateToUser(file)) throw unsafe()
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)).catch(() => {
        throw unsafe()
    })
    try {
        const current = await handle.stat()
        if (current.dev !== file.dev || current.ino !== file.ino || current.size > 8192 || !privateToUser(current)) throw unsafe()
        const { origin, token, expiresAt } = JSON.parse(protect(await handle.readFile(), true).toString())
        if (
            origin !== serverOrigin(origin) ||
            typeof token !== 'string' ||
            !/^ctu_cli_[A-Za-z0-9_-]{43}$/.test(token) ||
            !Number.isFinite(Date.parse(expiresAt))
        )
            throw unsafe()
        return { path, origin, token, expiresAt }
    } catch {
        throw unsafe()
    } finally {
        await handle.close()
    }
}

async function save(path, session) {
    const bytes = protect(JSON.stringify(session))
    const file = await open(path, 'wx', 0o600).catch(() => {
        throw unsafe()
    })
    try {
        await file.writeFile(bytes)
    } catch {
        await unlink(path).catch(() => {})
        throw unsafe()
    } finally {
        await file.close()
    }
}

function info(data, server) {
    const unexpected = () => new CliError('invalid_response', 'The server did not return a valid CLI session. Check its version.')
    const { workspaceId, workspaceName, expiresAt, projects, scopes } = data || {}
    const label = (value) => typeof value === 'string' && value.length > 0 && !/[\p{Cc}\p{Cf}]/u.test(value)
    if (
        !label(workspaceId) ||
        !label(workspaceName) ||
        typeof expiresAt !== 'string' ||
        !(Date.parse(expiresAt) > Date.now()) ||
        !Array.isArray(projects) ||
        !Array.isArray(scopes) ||
        !scopes.includes('project:read') ||
        scopes.some((s) => !['project:read', 'project:write'].includes(s))
    )
        throw unexpected()
    return {
        server,
        workspaceId,
        workspaceName,
        expiresAt,
        scopes,
        projects: projects.map((p) => {
            if (
                !p ||
                !label(p.name) ||
                typeof p.id !== 'string' ||
                !uuid.test(p.id) ||
                !['CHATFLOW', 'HARNESS', 'DASHFLOW'].includes(p.kind)
            )
                throw unexpected()
            return { id: p.id, name: p.name, kind: p.kind }
        })
    }
}

export async function readSession(remote) {
    return info(await remote.json(await remote.request(endpoint)), remote.origin)
}

async function revoke(remote) {
    try {
        if ((await remote.json(await remote.request(endpoint, { method: 'DELETE' })))?.revoked !== true)
            throw sessionError('Revocation was not confirmed. Retry cuttlely logout.')
    } catch (error) {
        if (error.details?.status !== 401) throw error
    }
}

async function login(ctx) {
    const { path, token, expiresAt } = ctx.saved
    if (token) {
        if (Date.parse(expiresAt) > Date.now())
            throw sessionError('An active session is saved. Run cuttlely logout before switching workspaces.')
        await unlink(path)
    }
    const key = 'ctu_cli_' + randomBytes(32).toString('base64url')
    const proof = createHash('sha256').update(key).digest('hex')
    const remote = ctx.remote(key)
    const { origin } = remote
    const url = origin + '/cli-login?challenge=' + proof.slice(8)
    const code = (proof.slice(0, 4) + '-' + proof.slice(4, 8)).toUpperCase()
    ctx.err(
        'Open this link in your browser and confirm the workspace.\n' +
            url +
            '\nEnter ' +
            code +
            ' only on ' +
            origin +
            '. Keep this code private.'
    )
    if (!ctx.flags['no-browser']) ctx.io.open?.(url)
    for (;;) {
        let data
        try {
            data = await readSession(remote)
        } catch (error) {
            // Older servers interpret the session path as a legacy URL-key check.
            if ([400, 404].includes(error.details?.status))
                throw sessionError('This server does not offer CLI sign-in. Check the version or use a scoped key.')
            if (error.details?.status === 503)
                throw sessionError(
                    'CLI sign-in is unavailable. Check server health and ask your administrator to confirm scoped access-key enforcement.'
                )
            if (error.details?.status !== 401) throw error
            await ctx.sleep(2500)
            continue
        }
        try {
            // Sign-in may take minutes. Recheck the destination after browser approval.
            const current = await store(ctx.home, false)
            if (current.path !== path || current.token) throw unsafe()
            await save(path, { origin, token: key, expiresAt: data.expiresAt })
        } catch (error) {
            await revoke(remote).catch(() => {})
            throw error
        }
        return data
    }
}

// Bind saved credentials to one normalized HTTPS origin. Never send them
// to a new host selected by a flag, shell environment or redirect.
export async function browserSession(ctx) {
    const { command, flags, args, server } = ctx
    const home = ctx.io.home ?? homedir()
    const saved = await store(home, command === 'login')
    if (command === 'login') return { data: await login({ ...ctx, home, saved }) }
    if (!saved.token) throw missing()
    if (server !== undefined && serverOrigin(server) !== saved.origin)
        throw sessionError('This session belongs to another server. Use cuttlely whoami with the matching server or sign in again.')
    const remote = ctx.remote(saved.token, saved.origin)
    if (command === 'logout') {
        await revoke(remote)
        if ((await store(home, false)).token === saved.token) await unlink(saved.path)
        return { data: { server: saved.origin, revoked: true } }
    }
    if (Date.parse(saved.expiresAt) <= Date.now()) throw sessionError('Session expired. Sign in again with cuttlely login --server URL.')
    if (command === 'whoami') return { data: await readSession(remote) }
    if (command === 'project state' && !uuid.test(args[0])) {
        const session = await readSession(remote)
        const matches = session.projects.filter((p) => p.kind === flags.kind.toUpperCase() && p.name === args[0])
        if (matches.length !== 1) throw sessionError('Use an exact, unique project name or a project ID from cuttlely whoami.')
        args[0] = matches[0].id
    }
    return { key: saved.token, origin: saved.origin }
}
