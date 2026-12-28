import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

import {
    flushVersions,
    getStore,
    isVersioningEnabled,
    recordFlowDeletion,
    recordFlowVersion,
    resetForTests,
    setGithubForTests,
    versionsDir
} from './index'
import { authEnv, checkToken, classifyFailure, GithubSync, parseRepo, scrub, validGithubBranch } from './github'
import { githubEndpoint } from './githubHost'
import { environmentListFingerprint } from './environments'
import { flowFolderName } from './serialize'
import { gitEnv, runGit, VersionStore } from './store'
import { useTestDeps, warnings } from './testDeps'

// Never a real token. Built so no secret scanner sees a token shape in this file.
// These tests run real git processes. On an idle box the slowest test takes about 4 s; while other builds run,
// some pass 5 s, Jest's default. 20 s leaves room for a busy box and still fails a hung git call quickly.
jest.setTimeout(20_000)

const TOKEN = ['test', 'token', 'NOT', 'REAL', '5d8e1f'].join('-')
const ID = '7d1f0c2a-aaaa-bbbb-cccc-ddddeeeeffff'
const lookupCredentials = async () => new Map()

function flow(instructions: string) {
    return {
        nodes: [
            {
                id: 'harnessChief_0',
                type: 'customNode',
                position: { x: 0, y: 0 },
                data: {
                    id: 'harnessChief_0',
                    name: 'harnessChief',
                    label: 'Harness Prime',
                    inputParams: [{ name: 'instructions', type: 'string' }],
                    inputs: { instructions }
                }
            }
        ],
        edges: []
    }
}

function save(text: string) {
    return recordFlowVersion(
        { id: ID, name: 'Bakery helper', type: 'CHATFLOW', flowData: JSON.stringify(flow(text)) },
        { lookupCredentials }
    )
}

// git for the test's own repos: no inherited GIT_* variables and no user config.
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('GIT_')) env[key] = value
    return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull, GIT_TERMINAL_PROMPT: '0', ...extra }
}

function plainGit(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(cwd) })
}

function bareMain(bare: string): string | null {
    try {
        return execFileSync('git', ['--git-dir', bare, 'rev-parse', '--verify', '-q', 'refs/heads/main'], {
            encoding: 'utf8',
            env: cleanEnv()
        }).trim()
    } catch {
        return null
    }
}

function bareRef(bare: string, ref: string): string | null {
    try {
        return execFileSync('git', ['--git-dir', bare, 'rev-parse', '--verify', '-q', ref], {
            encoding: 'utf8',
            env: cleanEnv()
        }).trim()
    } catch {
        return null
    }
}

function noteAuthorEnv(): NodeJS.ProcessEnv {
    return cleanEnv({
        GIT_AUTHOR_NAME: 'Cuttlely',
        GIT_AUTHOR_EMAIL: 'system@versions.local',
        GIT_COMMITTER_NAME: 'Cuttlely',
        GIT_COMMITTER_EMAIL: 'system@versions.local'
    })
}

function refOf(dir: string, ref: string): string | null {
    try {
        return plainGit(dir, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).trim() || null
    } catch {
        return null
    }
}

function deleteLatestCopyRefs(dir = versionsDir()) {
    const refs = plainGit(dir, 'for-each-ref', '--format=%(refname)', 'refs/versions/github-latest', 'refs/versions/github-owned')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    for (const ref of refs) plainGit(dir, 'update-ref', '-d', ref)
}

function deleteOwnedPathRefs(dir = versionsDir()) {
    const refs = plainGit(dir, 'for-each-ref', '--format=%(refname)', 'refs/versions/github-owned')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    for (const ref of refs) plainGit(dir, 'update-ref', '-d', ref)
}

function latestCopyTips(dir = versionsDir()): string[] {
    return plainGit(dir, 'for-each-ref', '--format=%(objectname)', 'refs/versions/github-latest')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
}

function ownedPathRecords(dir = versionsDir()): { latest: string; paths: string[] }[] {
    return plainGit(dir, 'for-each-ref', '--format=%(objectname)', 'refs/versions/github-owned')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((object) => JSON.parse(plainGit(dir, 'cat-file', 'blob', object)))
}

function localNetworkCommand(remote?: string) {
    return async (args: string[], env: Record<string, string>) => {
        const mapped = args.map((arg) => (/^https:\/\//i.test(arg) && remote ? `file://${remote}` : arg))
        try {
            const stdout = execFileSync(
                'git',
                ['-c', 'core.autocrlf=false', '-c', 'credential.helper=', '-c', 'protocol.ext.allow=never', ...mapped],
                { cwd: versionsDir(), env: gitEnv(versionsDir(), env), encoding: 'utf8' }
            )
            return { ok: true, stdout, stderr: '', timedOut: false }
        } catch (error) {
            const failure = error as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string }
            return {
                ok: false,
                stdout: String(failure.stdout || ''),
                stderr: String(failure.stderr || failure.message || ''),
                timedOut: false
            }
        }
    }
}

function remoteNote(bare: string, sha: string, work: string): string {
    fs.rmSync(work, { recursive: true, force: true })
    fs.mkdirSync(work, { recursive: true })
    const env = noteAuthorEnv()
    execFileSync('git', ['init', '-q'], { cwd: work, env })
    execFileSync('git', ['fetch', '-q', `file://${bare}`, 'refs/notes/commits:refs/notes/commits'], { cwd: work, env })
    return execFileSync('git', ['notes', 'show', sha], { cwd: work, env, encoding: 'utf8' }).trim()
}

function bareLog(bare: string): string {
    return execFileSync('git', ['--git-dir', bare, 'log', '-p', '--all'], { encoding: 'utf8', env: cleanEnv() })
}

function seedRemote(ref: string) {
    execFileSync('git', ['--git-dir', path.join(versionsDir(), '.git'), 'push', '-q', `file://${bare}`, `HEAD:${ref}`], {
        env: cleanEnv()
    })
}

// The previous environment copied: its branch and the recorded environment list, which is what a later server requires.
function seedRecordedVersions(ref: string, environments: { name: string; branch: string; server: string }[]) {
    seedRemote(ref)
    const work = path.join(tmp, `seed-notes-${ref.replace(/[^\w]+/g, '-')}`)
    fs.rmSync(work, { recursive: true, force: true })
    fs.mkdirSync(work, { recursive: true })
    const env = noteAuthorEnv()
    execFileSync('git', ['init', '-q'], { cwd: work, env })
    execFileSync('git', ['fetch', '-q', `file://${bare}`, `${ref}:refs/heads/seeded`], { cwd: work, env })
    const sha = execFileSync('git', ['rev-parse', 'refs/heads/seeded'], { cwd: work, env, encoding: 'utf8' }).trim()
    execFileSync('git', ['notes', 'add', '-f', '-m', environmentListFingerprint(environments), sha], { cwd: work, env })
    execFileSync('git', ['push', '-q', `file://${bare}`, 'refs/notes/commits:refs/notes/commits'], { cwd: work, env })
}

// A new tip on a branch that already has versions. note is recorded on that tip; null leaves the existing record.
function advancePrevious(branch: string, note: string | null): string {
    const work = path.join(tmp, `advance-${branch.replace(/[^\w]+/g, '-')}`)
    fs.rmSync(work, { recursive: true, force: true })
    fs.mkdirSync(work, { recursive: true })
    const env = noteAuthorEnv()
    execFileSync('git', ['init', '-q'], { cwd: work, env })
    execFileSync('git', ['fetch', '-q', `file://${bare}`, `${branch}:refs/heads/src`], { cwd: work, env })
    if (bareRef(bare, 'refs/notes/commits')) {
        execFileSync('git', ['fetch', '-q', `file://${bare}`, 'refs/notes/commits:refs/notes/commits'], { cwd: work, env })
    }
    execFileSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/src'], { cwd: work, env })
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'newer'], { cwd: work, env })
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, env, encoding: 'utf8' }).trim()
    const args = ['push', '-q', `file://${bare}`, `HEAD:${branch}`]
    if (note !== null) {
        execFileSync('git', ['notes', 'add', '-f', '-m', note, sha], { cwd: work, env })
        args.push('refs/notes/commits:refs/notes/commits')
    }
    execFileSync('git', args, { cwd: work, env })
    return sha
}

function makeBare(dir: string): string {
    execFileSync('git', ['init', '-q', '--bare', dir], { env: cleanEnv() })
    return dir
}

// A commit on the remote's main that this server does not have.
function foreignCommit(bare: string, work: string, branch = 'main', files: Record<string, string> = {}, message = 'Initial commit') {
    fs.mkdirSync(work, { recursive: true })
    const env = cleanEnv({
        GIT_AUTHOR_NAME: 'someone',
        GIT_AUTHOR_EMAIL: 'someone@example.invalid',
        GIT_COMMITTER_NAME: 'someone',
        GIT_COMMITTER_EMAIL: 'someone@example.invalid'
    })
    if (bareMain(bare)) execFileSync('git', ['clone', '-q', '-b', 'main', `file://${bare}`, '.'], { cwd: work, env })
    else execFileSync('git', ['init', '-q'], { cwd: work, env })
    fs.writeFileSync(path.join(work, 'README.md'), '# made on GitHub\n')
    for (const [name, content] of Object.entries(files)) {
        const full = path.join(work, ...name.split('/'))
        fs.mkdirSync(path.dirname(full), { recursive: true })
        fs.writeFileSync(full, content)
    }
    execFileSync('git', ['add', '-A'], { cwd: work, env })
    execFileSync('git', ['commit', '-q', '-m', message], { cwd: work, env })
    execFileSync('git', ['push', '-q', `file://${bare}`, `HEAD:refs/heads/${branch}`], { cwd: work, env })
}

function commitGithubChange(bare: string, work: string, change: (dir: string) => void, message: string): string {
    fs.mkdirSync(work, { recursive: true })
    const env = cleanEnv({
        GIT_AUTHOR_NAME: 'someone',
        GIT_AUTHOR_EMAIL: 'someone@example.invalid',
        GIT_COMMITTER_NAME: 'someone',
        GIT_COMMITTER_EMAIL: 'someone@example.invalid'
    })
    execFileSync('git', ['clone', '-q', '-b', 'main', `file://${bare}`, '.'], { cwd: work, env })
    change(work)
    execFileSync('git', ['add', '-A'], { cwd: work, env })
    execFileSync('git', ['commit', '-q', '-m', message], { cwd: work, env })
    execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/main'], { cwd: work, env })
    return bareMain(bare)!
}

function bareFile(repo: string, rev: string, file: string): string {
    return execFileSync('git', ['--git-dir', repo, 'show', `${rev}:${file}`], { encoding: 'utf8', env: cleanEnv() })
}

function bareMode(repo: string, rev: string, file: string): string {
    return execFileSync('git', ['--git-dir', repo, 'ls-tree', rev, '--', file], { encoding: 'utf8', env: cleanEnv() }).trim().split(/\s/)[0]
}

function bareGrep(repo: string, rev: string, text: string): string {
    return execFileSync('git', ['--git-dir', repo, 'grep', '-l', text, rev], { encoding: 'utf8', env: cleanEnv() })
}

function versionFiles(dir: string): Record<string, string> {
    const names = plainGit(dir, 'ls-tree', '-r', '--name-only', 'HEAD')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && line !== 'README.md')
    const files: Record<string, string> = {}
    for (const name of names) files[name] = plainGit(dir, 'show', `HEAD:${name}`)
    return files
}

function expectFastForwardOnly() {
    for (const call of gitCalls) {
        expect(call.args).not.toContain('--force')
        expect(call.args).not.toContain('--force-with-lease')
        expect(call.args.some((arg) => arg.startsWith('+refs/heads/'))).toBe(false)
    }
}

function allFiles(dir: string): string[] {
    const out: string[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) out.push(...allFiles(full))
        else out.push(full)
    }
    return out
}

let tmp: string
let bare: string
let gitCalls: { args: string[]; env: Record<string, string> }[]
let sync: GithubSync
// Stands in for Credentials: Github API rows by id and workspace, values held as the app would decrypt them.
let credentialRows: Map<string, { id: string; name: string; token: string; workspaceId: string; host?: string | null }>
const WS = 'ws-1'
const credentialStore = {
    async get(id: string, workspaceId: string) {
        const row = credentialRows.get(id)
        return row && row.workspaceId === workspaceId ? { id: row.id, name: row.name, token: row.token, host: row.host ?? null } : null
    },
    async create(input: { name: string; token: string; workspaceId: string; host?: string }) {
        const id = `cred-${credentialRows.size + 1}`
        credentialRows.set(id, { id, ...input })
        return { id, name: input.name }
    }
}
const savedEnv = { ...process.env }

function makeSync(options: Partial<ConstructorParameters<typeof GithubSync>[0]> = {}) {
    return new GithubSync({
        store: getStore,
        enabled: isVersioningEnabled,
        credentials: credentialStore,
        log: (message) => warnings.push(message),
        debounceMs: 0,
        retryMs: [60_000],
        onGit: (args, env) => gitCalls.push({ args, env }),
        ...options
    })
}

async function settle() {
    await flushVersions()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await sync.idle()
}

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-github-'))
    process.env.CUTTLELY_VERSIONS = 'on'
    process.env.CUTTLELY_VERSIONS_DIR = path.join(tmp, 'versions')
    process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES = 'on'
    useTestDeps()
    resetForTests()
    gitCalls = []
    credentialRows = new Map()
    bare = makeBare(path.join(tmp, 'remote.git'))
    sync = makeSync()
    setGithubForTests(sync)
})

afterEach(async () => {
    sync.stop()
    await sync.idle()
    // A finishing worker can schedule its next poll. Retire it before changing the shared store/env.
    sync.stop()
    setGithubForTests(null)
    process.env = { ...savedEnv }
    fs.rmSync(tmp, { recursive: true, force: true })
})

function expectTokenNowhere() {
    for (const call of gitCalls) expect(call.args.join(' ')).not.toContain(TOKEN)
    for (const file of allFiles(versionsDir())) expect(fs.readFileSync(file).toString('latin1')).not.toContain(TOKEN)
    expect(bareLog(bare)).not.toContain(TOKEN)
    for (const file of allFiles(bare)) expect(fs.readFileSync(file).toString('latin1')).not.toContain(TOKEN)
    expect(JSON.stringify(warnings)).not.toContain(TOKEN)
}

describe('repository and token input', () => {
    test.each([
        ['acme/flows', 'acme/flows'],
        [' acme/flows.git ', 'acme/flows'],
        ['https://github.com/acme/flows', 'acme/flows'],
        ['https://github.com/acme/flows.git/', 'acme/flows'],
        ['https://www.github.com/Acme-Co/my.flows_1', 'Acme-Co/my.flows_1'],
        ['acme/flows.GIT', 'acme/flows'],
        ['acme/flows.GiT', 'acme/flows'],
        [`acme/flows${'/'.repeat(80)}`, 'acme/flows'],
        [`acme/flows.git${'/'.repeat(40)}`, 'acme/flows']
    ])('%s is %s on github.com', (input, repo) => {
        expect(parseRepo(input)).toEqual({ repo, url: `https://github.com/${repo}.git` })
    })

    test.each([
        '',
        '/',
        '/'.repeat(40),
        '.git',
        'flows',
        'acme/flows/extra',
        'git@github.com:acme/flows.git',
        'https://user:pass@github.com/acme/flows',
        'http://github.com/acme/flows',
        'https://gitlab.com/acme/flows',
        'ssh://github.com/acme/flows',
        '-acme/flows',
        'acme/..'
    ])('refuses %j', (input) => {
        expect(() => parseRepo(input)).toThrow()
    })

    test('a file:// repository needs CUTTLELY_GITHUB_ALLOW_FILE_REMOTES', () => {
        expect(parseRepo(`file://${bare}`)).toEqual({ repo: `file://${bare}`, url: `file://${bare}` })
        delete process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES
        expect(() => parseRepo(`file://${bare}`)).toThrow('owner/name')
        process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES = 'on'
        expect(() => parseRepo('file://relative/path')).toThrow('absolute')
    })

    test('a token is one word of printable characters', () => {
        expect(checkToken(`  ${TOKEN}\n`)).toBe(TOKEN)
        expect(() => checkToken('')).toThrow('Paste a GitHub token.')
        expect(() => checkToken('two words')).toThrow()
        expect(() => checkToken('x'.repeat(401))).toThrow()
    })

    test('the token goes to git only as a header scoped to the repository, in the environment', () => {
        const env = authEnv('https://github.com/acme/flows.git', TOKEN)
        expect(env.GIT_CONFIG_COUNT).toBe('3')
        expect(env.GIT_CONFIG_KEY_0).toBe('http.https://github.com/acme/flows.git.extraHeader')
        expect(env.GIT_CONFIG_KEY_0).not.toContain(TOKEN)
        expect(env.GIT_CONFIG_KEY_1).toBe('http.followRedirects')
        expect(env.GIT_CONFIG_VALUE_1).toBe('false')
        expect(env.GIT_CONFIG_KEY_2).toBe('http.https://github.com.sslVerify')
        expect(env.GIT_CONFIG_VALUE_2).toBe('true')
        const header = env.GIT_CONFIG_VALUE_0.replace('Authorization: Basic ', '')
        expect(Buffer.from(header, 'base64').toString()).toBe(`x-access-token:${TOKEN}`)
        expect(authEnv(`file://${bare}`, TOKEN)).toEqual({})
    })

    test('scrub removes the token, its header, token shapes and URL passwords', () => {
        const header = Buffer.from(`x-access-token:${TOKEN}`).toString('base64')
        const shaped = ['gh', 'p_', 'a'.repeat(30)].join('')
        const text = `fatal: ${TOKEN} ${header} ${shaped} https://me:pw@github.com/x Authorization: Basic abc`
        const out = scrub(text, TOKEN)
        expect(out).not.toContain(TOKEN)
        expect(out).not.toContain(header)
        expect(out).not.toContain(shaped)
        expect(out).not.toContain('me:pw')
        expect(out).not.toContain('abc')
    })

    test.each([
        ['remote: error: GH006: Protected branch update failed', 'protected', false],
        ['remote: error: GH013: Repository rule violations found for refs/heads/main.', 'protected', false],
        [' ! [rejected]        main -> main (fetch first)', 'diverged', true],
        ['! refs/heads/main [rejected] (non-fast-forward)', 'diverged', true],
        ['remote: Repository not found.\nfatal: repository not found', 'auth', true],
        ['fatal: Authentication failed for https://github.com/acme/flows.git/', 'auth', true],
        ['fatal: unable to access: Could not resolve host: github.com', 'network', true],
        ['something new', 'other', true]
    ])('%s is %s', (stderr, kind, retry) => {
        expect(classifyFailure(stderr, 'acme/flows')).toMatchObject({ kind, retry })
    })

    test('a timeout is a network failure that retries', () => {
        expect(classifyFailure('', 'acme/flows', true)).toMatchObject({ kind: 'network', retry: true })
    })

    test('a long whitespace run before main is a rejected copy', () => {
        expect(classifyFailure(`rejected${' '.repeat(4000)}main`, 'acme/flows').kind).toBe('diverged')
        expect(classifyFailure('rejected\nmain', 'acme/flows').kind).toBe('diverged')
        expect(classifyFailure(`rejected${' '.repeat(80)}other`, 'acme/flows').kind).toBe('other')
        expect(classifyFailure('rejected foo\nmain', 'acme/flows').kind).toBe('other')
    })
})

describe('copying history to a repository', () => {
    test('not connected: history stays local and nothing is pushed', async () => {
        await save('One')
        await settle()
        expect(await sync.status()).toMatchObject({ enabled: true, connected: false, state: 'not-connected' })
        expect(bareMain(bare)).toBeNull()
        expect(gitCalls).toEqual([])
    })

    test('connect checks the repository, saves the token encrypted, and copies every version', async () => {
        await save('One')
        await save('Two')
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'refs/heads/main').trim()
        expect(bareMain(bare)).toBe(head)
        expect(status).toMatchObject({
            connected: true,
            credential: { id: 'cred-1', name: 'GitHub: test repository' },
            state: 'up-to-date',
            waiting: 0,
            lastCopiedVersion: head.slice(0, 7)
        })
        expect(status.connectedAt).toEqual(expect.any(String))
        expect(JSON.stringify(status)).not.toContain(TOKEN)

        const file = path.join(versionsDir(), '.git', 'versions-github.json')
        expect(fs.statSync(file).mode & 0o777).toBe(0o600)
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
        expect(saved.repo).toBe(`file://${bare}`)
        // The token is a Github API credential in Credentials. The file holds only its id and name.
        expect(saved.credential).toEqual({ id: 'cred-1', name: 'GitHub: test repository', workspaceId: WS })
        expect(credentialRows.get('cred-1')).toMatchObject({ token: TOKEN, workspaceId: WS })
        // Never in the work tree, so never committed.
        expect(plainGit(versionsDir(), 'status', '--porcelain').trim()).toBe('')
        expect(plainGit(versionsDir(), 'ls-files')).not.toContain('cuttlely-github')
        // No remote is added to the repo config, and nothing is force-pushed.
        expect(plainGit(versionsDir(), 'config', '--local', '--list')).not.toContain('remote.')
        for (const call of gitCalls) expect(call.args).not.toEqual(expect.arrayContaining(['--force']))
        for (const call of gitCalls) expect(call.args.some((arg) => arg.startsWith('+'))).toBe(false)
        expectTokenNowhere()
    })

    test('each new version is copied soon after it is saved', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const sha = await save('Two')
        expect(sha).toMatch(/^[0-9a-f]{40}$/)
        await settle()
        expect(bareMain(bare)).toBe(sha)
        expect(await sync.status()).toMatchObject({ state: 'up-to-date', waiting: 0 })
        expect(plainGit(versionsDir(), 'rev-parse', 'refs/versions/github').trim()).toBe(sha)
        expectTokenNowhere()
    })

    test('GitHub out of reach never blocks a save: it waits, retries on its own, and catches up', async () => {
        sync.stop()
        sync = makeSync({ retryMs: [40] })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const away = `${bare}-away`
        fs.renameSync(bare, away)
        const sha = await save('Two')
        expect(sha).toMatch(/^[0-9a-f]{40}$/)
        await settle()
        const waiting = await sync.status()
        expect(waiting.state).toBe('retrying')
        expect(waiting.message).toContain('Publishing keeps working')
        expect(waiting.nextTryAt).toEqual(expect.any(String))
        expect(waiting.waiting).toBe(1)
        fs.renameSync(away, bare)
        await new Promise((resolve) => setTimeout(resolve, 120))
        await sync.idle()
        expect(bareMain(bare)).toBe(sha)
        expect((await sync.status()).state).toBe('up-to-date')
        expectTokenNowhere()
    })

    test('Try again copies at once after a failure', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const away = `${bare}-away`
        fs.renameSync(bare, away)
        const sha = await save('Two')
        await settle()
        expect((await sync.status()).state).toBe('retrying')
        fs.renameSync(away, bare)
        const status = await sync.tryNow()
        expect(status.state).toBe('up-to-date')
        expect(bareMain(bare)).toBe(sha)
    })

    test('a file added on GitHub after a direct copy stays, and the next version is added on top', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const copied = bareMain(bare)!
        foreignCommit(bare, path.join(tmp, 'elsewhere'))
        const foreign = bareMain(bare)!
        expect(bareRef(bare, `${foreign}^`)).toBe(copied)
        await save('Two')
        await settle()
        const status = await sync.status()
        const tip = bareMain(bare)!
        expect(status.state).toBe('up-to-date')
        expect(tip).not.toBe(foreign)
        expect(bareRef(bare, `${tip}^`)).toBe(foreign)
        expect(bareFile(bare, tip, 'README.md')).toBe('# made on GitHub\n')
        expect(bareGrep(bare, tip, 'Two')).toContain('flows/')
        expectFastForwardOnly()
    })

    test('reconnecting after a direct copy and a later GitHub commit resumes from this server copy', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await save('Two')
        await settle()
        const copied = bareMain(bare)!
        foreignCommit(bare, path.join(tmp, 'direct-reconnect'))
        const added = bareMain(bare)!
        expect(bareRef(bare, `${added}^`)).toBe(copied)

        await sync.disconnect()
        const reconnected = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(reconnected.state).toBe('up-to-date')
        expect(bareMain(bare)).toBe(added)

        await save('Three')
        await settle()
        const tip = bareMain(bare)!
        expect((await sync.status()).state).toBe('up-to-date')
        expect(bareRef(bare, `${tip}^`)).toBe(added)
        expect(bareGrep(bare, tip, 'Three')).toContain('flows/')
        expectFastForwardOnly()
    })

    test('history replaced on GitHub stops the copy and is left unchanged', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const work = path.join(tmp, 'replaced')
        fs.mkdirSync(work)
        const env = cleanEnv({
            GIT_AUTHOR_NAME: 'someone',
            GIT_AUTHOR_EMAIL: 'someone@example.invalid',
            GIT_COMMITTER_NAME: 'someone',
            GIT_COMMITTER_EMAIL: 'someone@example.invalid'
        })
        execFileSync('git', ['init', '-q'], { cwd: work, env })
        fs.writeFileSync(path.join(work, 'README.md'), '# replaced\n')
        execFileSync('git', ['add', 'README.md'], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '-m', 'Replaced'], { cwd: work, env })
        execFileSync('git', ['push', '-q', '--force', `file://${bare}`, 'HEAD:refs/heads/main'], { cwd: work, env })
        const replaced = bareMain(bare)
        await save('Two')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('never overwrites GitHub')
        expect(status.message).not.toContain('Undo')
        expect(bareMain(bare)).toBe(replaced)
        const calls = gitCalls.length
        await save('Three')
        await settle()
        expect(gitCalls.length).toBe(calls)
        expect(bareMain(bare)).toBe(replaced)
    })

    test('a version saved after connecting still copies onto the existing repository', async () => {
        foreignCommit(bare, path.join(tmp, 'connect-first'))
        const foreign = bareMain(bare)!
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareMain(bare)).toBe(foreign)
        await save('One')
        await settle()
        const tip = bareMain(bare)!
        expect((await sync.status()).state).toBe('up-to-date')
        expect(tip).not.toBe(foreign)
        expect(bareRef(bare, `${tip}^`)).toBe(foreign)
        expect(bareFile(bare, tip, 'README.md')).toBe('# made on GitHub\n')
        expect(bareGrep(bare, tip, 'One')).toContain('flows/')
        expectFastForwardOnly()
    })

    test('connect copies onto a repository that already has a README and leaves that file in place', async () => {
        await save('One')
        foreignCommit(bare, path.join(tmp, 'elsewhere'), 'main', { LICENSE: 'keep this license\n', 'docs/guide.md': 'guide\n' })
        const foreign = bareMain(bare)
        const local = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const tip = bareMain(bare)
        expect(status.state).toBe('up-to-date')
        expect(tip).toBeTruthy()
        expect(tip).not.toBe(local)
        expect(tip).not.toBe(foreign)
        expect(bareRef(bare, `${tip}^`)).toBe(foreign)
        expect(bareFile(bare, tip!, 'README.md')).toBe('# made on GitHub\n')
        expect(bareFile(bare, tip!, 'LICENSE')).toBe('keep this license\n')
        expect(bareFile(bare, tip!, 'docs/guide.md')).toBe('guide\n')
        expect(bareFile(bare, tip!, `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`)).toContain(ID)
        expect(bareLog(bare)).toContain('Version-Flow:')
        expectFastForwardOnly()

        const second = await save('Two')
        await settle()
        const next = bareMain(bare)
        expect(next).not.toBe(tip)
        expect(bareRef(bare, `${next}^`)).toBe(tip)
        expect(bareFile(bare, next!, 'README.md')).toBe('# made on GitHub\n')
        expect(bareFile(bare, next!, 'LICENSE')).toBe('keep this license\n')
        expect(bareGrep(bare, next!, 'Two')).toContain('flows/')
        expect(local).not.toBe(second)

        await sync.disconnect()
        const kept = bareMain(bare)
        const third = await save('Three')
        await settle()
        expect(bareMain(bare)).toBe(kept)
        const again = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(again.state).toBe('up-to-date')
        const resumed = bareMain(bare)
        expect(bareRef(bare, `${resumed}^`)).toBe(kept)
        expect(bareFile(bare, resumed!, 'README.md')).toBe('# made on GitHub\n')
        expect(bareGrep(bare, resumed!, 'Three')).toContain('flows/')
        expect(resumed).not.toBe(third)
        expectFastForwardOnly()
    })

    test('a version whose files already match is still copied, so another server can read it', async () => {
        await save('One')
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        foreignCommit(bare, path.join(tmp, 'same-files'), 'main', versionFiles(versionsDir()))
        const foreign = bareMain(bare)!
        expect(bareFile(bare, foreign, folder)).toBe(plainGit(versionsDir(), 'show', `HEAD:${folder}`))
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const tip = bareMain(bare)!
        expect(status.state).toBe('up-to-date')
        expect(tip).not.toBe(foreign)
        expect(bareRef(bare, `${tip}^`)).toBe(foreign)
        expect(
            execFileSync('git', ['--git-dir', bare, 'rev-list', '--count', `${foreign}..${tip}`], {
                encoding: 'utf8',
                env: cleanEnv()
            }).trim()
        ).toBe('1')
        expect(execFileSync('git', ['--git-dir', bare, 'log', '-1', '--format=%B', tip], { encoding: 'utf8', env: cleanEnv() })).toContain(
            'Version-Flow:'
        )
        expect(bareFile(bare, tip, 'README.md')).toBe('# made on GitHub\n')
        expect(bareFile(bare, tip, folder)).toBe(plainGit(versionsDir(), 'show', `HEAD:${folder}`))
        expect(remoteNote(bare, tip, path.join(tmp, 'note-same'))).toBe(environmentListFingerprint(sync.environments()))
        expectFastForwardOnly()

        await sync.disconnect()
        await sync.setEnvironment('prod')
        const read = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(read).toMatchObject({ role: 'read', state: 'up-to-date' })
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(tip)
        expect(bareMain(bare)).toBe(tip)
    })

    test('a GitHub-added exact-match path stays GitHub-owned when a later version changes it', async () => {
        const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
        const file = `flows/${flowFolderName({ id: other, name: 'Catering quotes' })}/nodes/harnessChief_0.json`
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)

        sync.stop()
        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('first quote')) },
            { lookupCredentials }
        )
        await flushVersions()
        const matching = plainGit(versionsDir(), 'show', `HEAD:${file}`)
        foreignCommit(bare, path.join(tmp, 'exact-match-owned'), 'main', {
            [file]: matching,
            [file.replace(/nodes\/[^/]+$/, 'flow.json')]: plainGit(
                versionsDir(),
                'show',
                `HEAD:${file.replace(/nodes\/[^/]+$/, 'flow.json')}`
            )
        })

        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()
        expect((await sync.status()).state).toBe('up-to-date')
        const matched = bareMain(bare)!
        expect(bareFile(bare, matched, file)).toBe(matching)
        expect(ownedPathRecords()[0]).toMatchObject({ latest: matched })
        expect(ownedPathRecords()[0].paths.map((entry) => entry.toLowerCase())).not.toContain(file.toLowerCase())

        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('changed quote')) },
            { lookupCredentials }
        )
        expect(plainGit(versionsDir(), 'show', `HEAD:${file}`)).not.toBe(matching)
        await settle()

        const stopped = await sync.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain(file)
        expect(stopped.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(matched)
        expect(bareFile(bare, matched, file)).toBe(matching)
        expect(stopped.recovery!.replace).toEqual([expect.objectContaining({ file, reason: 'not-owned' })])
        expect(stopped.message).not.toContain('Move that file')
        expect((await sync.tryNow()).state).toBe('stopped')
        expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(ownedPathRecords()[0].paths).toContain(file)
        expectFastForwardOnly()
    })

    test('an exact-match GitHub path stays GitHub-owned across Disconnect and Connect', async () => {
        const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
        const file = `flows/${flowFolderName({ id: other, name: 'Catering quotes' })}/nodes/harnessChief_0.json`
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await sync.disconnect()

        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('first quote')) },
            { lookupCredentials }
        )
        await flushVersions()
        const matching = plainGit(versionsDir(), 'show', `HEAD:${file}`)
        foreignCommit(bare, path.join(tmp, 'exact-match-reconnect'), 'main', {
            [file]: matching,
            [file.replace(/nodes\/[^/]+$/, 'flow.json')]: plainGit(
                versionsDir(),
                'show',
                `HEAD:${file.replace(/nodes\/[^/]+$/, 'flow.json')}`
            )
        })
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const matched = bareMain(bare)!
        expect(bareFile(bare, matched, file)).toBe(matching)
        expect(ownedPathRecords()[0].paths).not.toContain(file)

        await sync.disconnect()
        deleteOwnedPathRefs()
        expect(ownedPathRecords()).toEqual([])
        const connected = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(connected.state).toBe('up-to-date')
        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('changed quote')) },
            { lookupCredentials }
        )
        expect(plainGit(versionsDir(), 'show', `HEAD:${file}`)).not.toBe(matching)
        await settle()

        const stopped = await sync.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain(file)
        expect(stopped.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(matched)
        expect(bareFile(bare, matched, file)).toBe(matching)
        expect(stopped.recovery!.replace).toEqual([expect.objectContaining({ file, reason: 'not-owned' })])
        expect(stopped.message).not.toContain('Move that file')
        expect((await sync.tryNow()).state).toBe('stopped')
        expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(ownedPathRecords()[0].paths).toContain(file)
        expectFastForwardOnly()
    })

    test.each([
        ['direct', false],
        ['grafted', true]
    ])('deleting an exact-match GitHub-owned flow stops a %s-origin copy', async (_copy, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'exact-delete-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)

        const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
        const folder = `flows/${flowFolderName({ id: other, name: 'Catering quotes' })}`
        sync.stop()
        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('first quote')) },
            { lookupCredentials }
        )
        await flushVersions()
        const matching = Object.fromEntries(Object.entries(versionFiles(versionsDir())).filter(([file]) => file.startsWith(`${folder}/`)))
        const matched = commitGithubChange(
            bare,
            path.join(tmp, 'exact-delete-match'),
            (work) => {
                for (const [file, content] of Object.entries(matching)) {
                    const full = path.join(work, ...file.split('/'))
                    fs.mkdirSync(path.dirname(full), { recursive: true })
                    fs.writeFileSync(full, content)
                }
            },
            'Add matching flow files'
        )
        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()
        expect((await sync.status()).state).toBe('up-to-date')
        expect(ownedPathRecords()[0].paths.some((file) => file.startsWith(`${folder}/`))).toBe(false)
        const beforeDeletion = bareMain(bare)!
        expect(bareRef(bare, `${beforeDeletion}^`)).toBe(matched)

        await recordFlowDeletion({ id: other, name: 'Catering quotes' })
        await settle()

        const stopped = await sync.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain(`${folder}/`)
        expect(stopped.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(beforeDeletion)
        expect(bareFile(bare, beforeDeletion, `${folder}/flow.json`)).toContain(other)
        expect(stopped.recovery!.remove.map((row) => row.file).sort()).toEqual(Object.keys(matching).sort())
        const record = scopeRefs()
        for (const ack of [undefined, false]) {
            const calls = gitCalls.length
            await expect(sync.tryNow(stopped.recovery!.reviewId, ack)).rejects.toMatchObject({ status: 409, message: REVIEW_RELOAD })
            expect(gitCalls).toHaveLength(calls)
            expect(scopeRefs()).toBe(record)
            expect(bareMain(bare)).toBe(beforeDeletion)
            expect((await sync.status()).recovery!.reviewId).toBe(stopped.recovery!.reviewId)
        }
        expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(bareFile(bare, bareMain(bare)!, 'README.md')).toBeTruthy()
        expect(
            execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8', env: cleanEnv() })
        ).not.toContain(folder)
        expectFastForwardOnly()
    })

    test('a file added on GitHub after a copy stays, and the next version is added on top', async () => {
        await save('One')
        foreignCommit(bare, path.join(tmp, 'base-readme'))
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const landed = bareMain(bare)!
        const work = path.join(tmp, 'later')
        fs.mkdirSync(work)
        const env = cleanEnv({
            GIT_AUTHOR_NAME: 'someone',
            GIT_AUTHOR_EMAIL: 'someone@example.invalid',
            GIT_COMMITTER_NAME: 'someone',
            GIT_COMMITTER_EMAIL: 'someone@example.invalid'
        })
        execFileSync('git', ['clone', '-q', '-b', 'main', `file://${bare}`, '.'], { cwd: work, env })
        fs.mkdirSync(path.join(work, 'notes'))
        fs.writeFileSync(path.join(work, 'notes', 'later.md'), 'keep this note\n')
        execFileSync('git', ['add', 'notes/later.md'], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '-m', 'A note on GitHub'], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/main'], { cwd: work, env })
        const added = bareMain(bare)!
        await save('Two')
        await settle()
        const status = await sync.status()
        const tip = bareMain(bare)!
        expect(status.state).toBe('up-to-date')
        expect(tip).not.toBe(added)
        expect(bareRef(bare, `${tip}^`)).toBe(added)
        expect(bareFile(bare, tip, 'notes/later.md')).toBe('keep this note\n')
        expect(bareFile(bare, tip, 'README.md')).toBe('# made on GitHub\n')
        expect(bareRef(bare, `${added}^`)).toBe(landed)
        expect(bareGrep(bare, tip, 'Two')).toContain('flows/')
        expectFastForwardOnly()
        await sync.disconnect()
        const again = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(again.state).toBe('up-to-date')
        expect(bareMain(bare)).toBe(tip)
        expect(bareFile(bare, tip, 'notes/later.md')).toBe('keep this note\n')
    })

    test('resetting the branch to an older graft stops before GitHub is changed', async () => {
        foreignCommit(bare, path.join(tmp, 'graft-reset-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const latest = bareMain(bare)!
        const latestRecorded = refOf(versionsDir(), 'refs/versions/github')
        const latestGraft = refOf(versionsDir(), 'refs/versions/github-remote')
        expect(latest).not.toBe(first)

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await save('Three')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(first)
        expect(refOf(versionsDir(), 'refs/versions/github')).toBe(latestRecorded)
        expect(refOf(versionsDir(), 'refs/versions/github-remote')).toBe(latestGraft)
        expectFastForwardOnly()
    })

    test('resetting a direct-copy branch to an older copy stops before GitHub is changed', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const latest = bareMain(bare)!
        expect(latest).not.toBe(first)

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await save('Three')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('not the history this server has')
        expect(bareMain(bare)).toBe(first)
        expectFastForwardOnly()
    })

    test('a graft reset stays stopped after Disconnect and Connect', async () => {
        foreignCommit(bare, path.join(tmp, 'graft-reconnect-reset-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        expect(bareMain(bare)).not.toBe(first)

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await sync.disconnect()
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
        expect(bareMain(bare)).toBe(first)
        expect((await sync.status()).connected).toBe(false)
        expectFastForwardOnly()
    })

    test('a direct-copy reset stays stopped after Disconnect and Connect', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        expect(bareMain(bare)).not.toBe(first)

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await sync.disconnect()
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
        expect(bareMain(bare)).toBe(first)
        expect((await sync.status()).connected).toBe(false)
        expectFastForwardOnly()
    })

    test.each([
        ['direct', false],
        ['grafted', true]
    ])('accepted GitHub tips above a %s copy protect every earlier tip after disconnects', async (_copy, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'accepted-tip-graft-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const copied = bareMain(bare)!
        await sync.disconnect()

        const firstAccepted = commitGithubChange(
            bare,
            path.join(tmp, `accepted-tip-${grafted ? 'graft' : 'direct'}`),
            (work) => {
                fs.mkdirSync(path.join(work, 'notes'), { recursive: true })
                fs.writeFileSync(path.join(work, 'notes', 'accepted.md'), 'keep this accepted file\n')
            },
            'Add an accepted file'
        )
        expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({ state: 'up-to-date' })
        expect(bareMain(bare)).toBe(firstAccepted)
        expect(ownedPathRecords()[0]).toMatchObject({ latest: firstAccepted })
        await sync.disconnect()

        const latestAccepted = commitGithubChange(
            bare,
            path.join(tmp, `accepted-tip-latest-${grafted ? 'graft' : 'direct'}`),
            (work) => fs.writeFileSync(path.join(work, 'notes', 'latest.md'), 'keep the latest accepted file\n'),
            'Add another accepted file'
        )
        expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({ state: 'up-to-date' })
        expect(ownedPathRecords()[0]).toMatchObject({ latest: latestAccepted })
        await sync.disconnect()

        for (const earlier of [copied, firstAccepted]) {
            const pushes = gitCalls.filter((call) => call.args[0] === 'push').length
            execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', earlier], { env: cleanEnv() })
            await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
                status: 409,
                message: expect.stringContaining('not the history this server has')
            })
            expect(gitCalls.filter((call) => call.args[0] === 'push')).toHaveLength(pushes)
            expect(bareMain(bare)).toBe(earlier)
            expect((await sync.status()).connected).toBe(false)
        }
        expect(bareFile(bare, latestAccepted, 'notes/accepted.md')).toBe('keep this accepted file\n')
        expect(bareFile(bare, latestAccepted, 'notes/latest.md')).toBe('keep the latest accepted file\n')
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', latestAccepted], { env: cleanEnv() })
        expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({ state: 'up-to-date' })
        expect(bareMain(bare)).toBe(latestAccepted)
    })

    test('a duplicated repository scope cannot claim and replace existing version files', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await sync.disconnect()

        const duplicate = makeBare(path.join(tmp, 'duplicate.git'))
        execFileSync('git', ['--git-dir', bare, 'push', '-q', `file://${duplicate}`, 'refs/heads/main:refs/heads/main'], {
            env: cleanEnv()
        })
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/nodes/harnessChief_0.json`
        const before = bareFile(duplicate, first, file)
        await save('Two')

        const pushes = gitCalls.filter((call) => call.args[0] === 'push').length
        const stopped = await sync.connect({ repo: `file://${duplicate}`, token: TOKEN }, WS)
        expect(stopped.state).toBe('stopped')
        expect(stopped.recovery!.replace[0].reason).toBe('not-owned')
        expect(gitCalls.filter((call) => call.args[0] === 'push')).toHaveLength(pushes)
        expect(bareMain(duplicate)).toBe(first)
        expect(bareFile(duplicate, first, file)).toBe(before)
        expect((await sync.status()).connected).toBe(true)
        expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(bareFile(duplicate, bareMain(duplicate)!, file)).toContain('Two')
        expectFastForwardOnly()
    })

    test('a duplicated publish branch scope cannot claim and replace existing version files', async () => {
        const onMain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const onPreview = [
            { name: 'Dev', branch: 'preview', server: 'dev' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await sync.setEnvironment('dev', onMain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await sync.disconnect()
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/preview', first], { env: cleanEnv() })
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/nodes/harnessChief_0.json`
        const before = bareFile(bare, first, file)
        await save('Two')
        await sync.setEnvironment('dev', onPreview)

        const pushes = gitCalls.filter((call) => call.args[0] === 'push').length
        const stopped = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(stopped.state).toBe('stopped')
        expect(stopped.recovery!.replace[0].reason).toBe('not-owned')
        expect(gitCalls.filter((call) => call.args[0] === 'push')).toHaveLength(pushes)
        expect(bareRef(bare, 'refs/heads/preview')).toBe(first)
        expect(bareFile(bare, first, file)).toBe(before)
        expect((await sync.status()).connected).toBe(true)
        expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(bareFile(bare, bareRef(bare, 'refs/heads/preview')!, file)).toContain('Two')
        expectFastForwardOnly()
    })

    test('the latest-copy record for one repository does not block a different repository', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const firstRepoTip = bareMain(bare)
        await sync.disconnect()

        const other = makeBare(path.join(tmp, 'other.git'))
        const status = await sync.connect({ repo: `file://${other}`, token: TOKEN }, WS)

        expect(status.state).toBe('up-to-date')
        expect(bareMain(other)).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
        expect(bareMain(bare)).toBe(firstRepoTip)
        expectFastForwardOnly()
    })

    test('a mode-only GitHub change to a copied version file stops the next copy', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        const work = path.join(tmp, 'mode-only')
        fs.mkdirSync(work)
        const env = cleanEnv({
            GIT_AUTHOR_NAME: 'someone',
            GIT_AUTHOR_EMAIL: 'someone@example.invalid',
            GIT_COMMITTER_NAME: 'someone',
            GIT_COMMITTER_EMAIL: 'someone@example.invalid'
        })
        execFileSync('git', ['clone', '-q', '-b', 'main', `file://${bare}`, '.'], { cwd: work, env })
        execFileSync('git', ['update-index', '--chmod=+x', file], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '-m', 'Make the version file executable'], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/main'], { cwd: work, env })
        const changed = bareMain(bare)!
        expect(bareMode(bare, changed, file)).toBe('100755')

        await save('Two')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain(file)
        expect(status.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(changed)
        expect(bareMode(bare, changed, file)).toBe('100755')
        expect(status.recovery!.replace).toEqual([expect.objectContaining({ file, reason: 'changed-on-github', modeOnly: true })])
        expect((await sync.tryNow(status.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(bareMode(bare, bareMain(bare)!, file)).toBe('100644')
        expectFastForwardOnly()
    })

    test('a mode-only GitHub change to a copied version file stops a grafted copy', async () => {
        foreignCommit(bare, path.join(tmp, 'mode-only-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        const work = path.join(tmp, 'mode-only-grafted')
        fs.mkdirSync(work)
        const env = cleanEnv({
            GIT_AUTHOR_NAME: 'someone',
            GIT_AUTHOR_EMAIL: 'someone@example.invalid',
            GIT_COMMITTER_NAME: 'someone',
            GIT_COMMITTER_EMAIL: 'someone@example.invalid'
        })
        execFileSync('git', ['clone', '-q', '-b', 'main', `file://${bare}`, '.'], { cwd: work, env })
        execFileSync('git', ['update-index', '--chmod=+x', file], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '-m', 'Make the version file executable'], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/main'], { cwd: work, env })
        const changed = bareMain(bare)!

        await save('Two')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain(file)
        expect(status.message).toContain('has a different')
        expect(status.message).not.toContain('Move that file')
        expect(bareMain(bare)).toBe(changed)
        expect(bareMode(bare, changed, file)).toBe('100755')
        expect(status.recovery!.replace).toEqual([expect.objectContaining({ file, reason: 'changed-on-github', modeOnly: true })])
        expect((await sync.tryNow(status.recovery!.reviewId, true)).state).toBe('up-to-date')
        expect(bareMode(bare, bareMain(bare)!, file)).toBe('100644')
        expectFastForwardOnly()
    })

    test.each([
        ['direct', false],
        ['grafted', true]
    ])('a GitHub deletion of a copied file stops a %s copy and leaves the remote unchanged', async (_copy, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'delete-copied-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        const changed = commitGithubChange(
            bare,
            path.join(tmp, 'delete-copied'),
            (work) => fs.unlinkSync(path.join(work, ...file.split('/'))),
            'Delete a copied file'
        )

        await save('Two')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain(file)
        expect(status.message).toContain('never overwrites GitHub')
        expect(status.message).toContain('no longer has')
        expect(status.message).toContain('Restore it at that path')
        expect(status.message).not.toContain('Move that file')
        expect(bareMain(bare)).toBe(changed)
        expect(
            execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', changed], { encoding: 'utf8', env: cleanEnv() })
        ).not.toContain(file)

        expect(status.recovery?.restore).toEqual([file])
        expect(status.recovery?.keepDeleted).toEqual([])
        const review = status.recovery!.reviewId
        expect((await sync.tryNow()).state).toBe('stopped')
        expect(bareMain(bare)).toBe(changed)
        await expect(sync.tryNow('0'.repeat(64))).rejects.toThrow()
        expect((await sync.tryNow(review)).state).toBe('up-to-date')
        expect(bareFile(bare, bareMain(bare)!, file)).toContain(ID)
        await expect(sync.tryNow(review)).rejects.toThrow()
        await save('Three')
        await settle()
        expect((await sync.status()).state).toBe('up-to-date')
        expectFastForwardOnly()
    })

    test.each(['local', 'remote', 'edited file'])('review becomes stale after a %s change', async (change) => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`
        commitGithubChange(bare, path.join(tmp, 'lost'), (work) => fs.unlinkSync(path.join(work, folder, 'edges.json')), 'Delete edges')
        await save('Two')
        await settle()
        const review = (await sync.status()).recovery!.reviewId
        if (change === 'local') await save('Three')
        else
            commitGithubChange(
                bare,
                path.join(tmp, 'edited'),
                (work) => fs.writeFileSync(path.join(work, change === 'remote' ? 'other.txt' : folder + '/flow.json'), 'edited'),
                'Edit'
            )
        const before = bareMain(bare)
        const stopped = await sync.tryNow(review)
        expect(stopped.state).toBe('stopped')
        expect(stopped.recovery?.reviewId).not.toBe(review)
        expect(bareMain(bare)).toBe(before)
        if (change === 'edited file') expect((await sync.tryNow()).recovery).toBeUndefined()
    })

    test.each([
        ['direct', false],
        ['grafted', true]
    ])('a local flow deletion cannot accept a GitHub deletion from a %s copy', async (_copy, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'delete-both-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`
        const changed = commitGithubChange(
            bare,
            path.join(tmp, 'delete-both'),
            (work) => fs.rmSync(path.join(work, ...folder.split('/')), { recursive: true }),
            'Delete copied flow files'
        )

        await recordFlowDeletion({ id: ID, name: 'Bakery helper' })
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain(`${folder}/`)
        expect(status.message).toContain('never overwrites GitHub')
        expect(status.message).toContain('no longer has')
        expect(status.message).toContain('Restore it at that path')
        expect(status.message).not.toContain('Move that file')
        expect(bareMain(bare)).toBe(changed)
        expect(ownedPathRecords()[0].paths.some((entry) => entry.startsWith(`${folder}/`))).toBe(true)

        expect(status.recovery?.restore).toEqual([])
        expect(status.recovery?.keepDeleted).toContain(folder + '/edges.json')
        expect((await sync.tryNow(status.recovery!.reviewId)).state).toBe('up-to-date')
        expect(ownedPathRecords()[0].paths.some((entry) => entry.startsWith(folder + '/'))).toBe(false)
        expect(bareMode(bare, bareMain(bare)!, folder + '/edges.json')).toBe('')
        expectFastForwardOnly()
    })

    test.each([
        ['direct', false],
        ['grafted', true]
    ])('a GitHub move of a copied file stops a %s copy and leaves the remote unchanged', async (_copy, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'move-copied-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        const moved = 'archive/flow.json'
        const changed = commitGithubChange(
            bare,
            path.join(tmp, 'move-copied'),
            (work) => {
                const source = path.join(work, ...file.split('/'))
                const target = path.join(work, ...moved.split('/'))
                fs.mkdirSync(path.dirname(target), { recursive: true })
                fs.copyFileSync(source, target)
                fs.unlinkSync(source)
            },
            'Move a copied file'
        )

        await save('Two')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain(file)
        expect(status.message).toContain('never overwrites GitHub')
        expect(status.message).toContain('no longer has')
        expect(status.message).toContain('Restore it at that path')
        expect(status.message).not.toContain('Move that file')
        expect(bareMain(bare)).toBe(changed)
        const names = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', changed], {
            encoding: 'utf8',
            env: cleanEnv()
        }).split('\n')
        expect(names).toContain(moved)
        expect(names).not.toContain(file)
    })

    test('a directory in place of a missing file cannot be approved', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const changed = commitGithubChange(
            bare,
            path.join(tmp, 'collision'),
            (work) => {
                const target = path.join(work, 'flows', flowFolderName({ id: ID, name: 'Bakery helper' }), 'edges.json')
                fs.unlinkSync(target)
                fs.mkdirSync(target)
                fs.writeFileSync(path.join(target, 'keep.txt'), 'protected')
            },
            'Replace with directory'
        )
        await save('Two')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.recovery).toBeUndefined()
        expect(bareMain(bare)).toBe(changed)
    })

    test('a GitHub deletion of the root README stops the next direct copy and leaves the remote unchanged', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const changed = commitGithubChange(
            bare,
            path.join(tmp, 'delete-root-readme'),
            (work) => fs.unlinkSync(path.join(work, 'README.md')),
            'Delete the root README'
        )

        await save('Two')
        await settle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('README.md')
        expect(status.recovery).toBeUndefined()
        expect(status.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(changed)
        expect(
            execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', changed], { encoding: 'utf8', env: cleanEnv() })
        ).not.toContain('README.md')
    })

    test.each([
        ['direct', false],
        ['grafted', true]
    ])('a server-produced flow deletion clears %s ownership and a later version can add the path again', async (_copy, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'local-delete-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`

        await recordFlowDeletion({ id: ID, name: 'Bakery helper' })
        await settle()

        expect((await sync.status()).state).toBe('up-to-date')
        expect(ownedPathRecords()[0].paths.some((file) => file.startsWith(`${folder}/`))).toBe(false)
        expect(
            execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', bareMain(bare)!], { encoding: 'utf8', env: cleanEnv() })
        ).not.toContain(`${folder}/`)

        await save('Three')
        await settle()

        expect((await sync.status()).state).toBe('up-to-date')
        expect(ownedPathRecords()[0].paths.some((file) => file.startsWith(`${folder}/`))).toBe(true)
        expect(bareFile(bare, bareMain(bare)!, `${folder}/flow.json`)).toContain(ID)
    })

    test.each([
        ['direct-origin', false],
        ['existing-history', true]
    ])('one sync replays a deletion and later re-creation over %s history', async (_history, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'replay-delete-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        sync.stop()
        setGithubForTests(null)

        await recordFlowDeletion({ id: ID, name: 'Bakery helper' })
        await flushVersions()
        await save('Recreated in the same sync')
        await flushVersions()
        const githubTip = commitGithubChange(
            bare,
            path.join(tmp, `replay-delete-${grafted ? 'existing' : 'direct'}`),
            (work) => fs.writeFileSync(path.join(work, 'github-note.txt'), 'keep this file\n'),
            'Add an unrelated file'
        )

        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()

        const status = await sync.status()
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`
        const tip = bareMain(bare)!
        expect(status.state).toBe('up-to-date')
        expect(tip).not.toBe(githubTip)
        expect(bareFile(bare, tip, 'github-note.txt')).toBe('keep this file\n')
        expect(bareFile(bare, tip, `${folder}/nodes/harnessChief_0.json`)).toContain('Recreated in the same sync')
    })

    test.each([
        ['direct-origin', false],
        ['existing-history', true]
    ])('one sync moves a flow path over %s history', async (_history, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'replay-move-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        sync.stop()
        setGithubForTests(null)

        await recordFlowVersion(
            { id: ID, name: 'Cafe helper', type: 'CHATFLOW', flowData: JSON.stringify(flow('Moved path content')) },
            { lookupCredentials }
        )
        await flushVersions()
        commitGithubChange(
            bare,
            path.join(tmp, `replay-move-${grafted ? 'existing' : 'direct'}`),
            (work) => fs.writeFileSync(path.join(work, 'github-note.txt'), 'keep this file\n'),
            'Add an unrelated file'
        )

        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()

        const tip = bareMain(bare)!
        const before = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`
        const after = `flows/${flowFolderName({ id: ID, name: 'Cafe helper' })}`
        const files = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', tip], {
            encoding: 'utf8',
            env: cleanEnv()
        })
        expect((await sync.status()).state).toBe('up-to-date')
        expect(files).not.toContain(`${before}/`)
        expect(files).toContain(`${after}/flow.json`)
        expect(bareFile(bare, tip, `${after}/nodes/harnessChief_0.json`)).toContain('Moved path content')
        expect(bareFile(bare, tip, 'github-note.txt')).toBe('keep this file\n')
    })

    test.each([
        ['direct-origin', false],
        ['existing-history', true]
    ])('one sync replays an added and then deleted flow over %s history', async (_history, grafted) => {
        const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
        if (grafted) foreignCommit(bare, path.join(tmp, 'replay-add-delete-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        sync.stop()
        setGithubForTests(null)

        await recordFlowVersion(
            { id: other, name: 'Short visit', type: 'CHATFLOW', flowData: JSON.stringify(flow('Temporary content')) },
            { lookupCredentials }
        )
        await flushVersions()
        await recordFlowDeletion({ id: other, name: 'Short visit' })
        await flushVersions()
        commitGithubChange(
            bare,
            path.join(tmp, `replay-add-delete-${grafted ? 'existing' : 'direct'}`),
            (work) => fs.writeFileSync(path.join(work, 'github-note.txt'), 'keep this file\n'),
            'Add an unrelated file'
        )

        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()

        const tip = bareMain(bare)!
        const folder = `flows/${flowFolderName({ id: other, name: 'Short visit' })}`
        const files = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', tip], {
            encoding: 'utf8',
            env: cleanEnv()
        })
        expect((await sync.status()).state).toBe('up-to-date')
        expect(files).not.toContain(`${folder}/`)
        expect(bareFile(bare, tip, 'github-note.txt')).toBe('keep this file\n')
    })

    test.each([
        ['direct-origin', false],
        ['existing-history', true]
    ])('a GitHub edit before a deletion and re-creation replay stops %s with nothing written', async (_history, grafted) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'replay-edit-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        sync.stop()
        setGithubForTests(null)

        await recordFlowDeletion({ id: ID, name: 'Bakery helper' })
        await flushVersions()
        await save('Recreated after the GitHub edit')
        await flushVersions()
        const file = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        const changed = commitGithubChange(
            bare,
            path.join(tmp, `replay-edit-${grafted ? 'existing' : 'direct'}`),
            (work) => fs.writeFileSync(path.join(work, ...file.split('/')), 'changed on GitHub\n'),
            'Change a copied file'
        )

        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('already has')
        expect(status.message).toContain('Move that file')
        expect(bareMain(bare)).toBe(changed)
        expect(bareFile(bare, changed, file)).toBe('changed on GitHub\n')
    })

    test('copy completeness rejects a tree that retains a locally deleted flow', async () => {
        await save('One')
        await flushVersions()
        const before = refOf(versionsDir(), 'refs/heads/main')!
        await recordFlowDeletion({ id: ID, name: 'Bakery helper' })
        await flushVersions()
        const deletion = refOf(versionsDir(), 'refs/heads/main')!
        const carriesVersionFiles = Reflect.get(sync, 'carriesVersionFiles').bind(sync) as (
            treeSha: string,
            localSha: string,
            trees: Map<string, unknown>
        ) => Promise<boolean>

        expect(await carriesVersionFiles(before, deletion, new Map())).toBe(false)
        expect(await carriesVersionFiles(deletion, deletion, new Map())).toBe(true)
    })

    test('a later version that would replace an existing path stops and leaves GitHub unchanged', async () => {
        const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
        const blocked = `flows/${flowFolderName({ id: other, name: 'Catering quotes' })}/flow.json`
        await save('One')
        foreignCommit(bare, path.join(tmp, 'blocked'), 'main', { [blocked]: 'already here\n' })
        const foreign = bareMain(bare)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('up-to-date')
        expect(bareFile(bare, bareMain(bare)!, blocked)).toBe('already here\n')
        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('quotes')) },
            { lookupCredentials }
        )
        await settle()
        const stopped = await sync.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain(blocked)
        expect(stopped.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).not.toBe(foreign)
        expect(bareFile(bare, bareMain(bare)!, blocked)).toBe('already here\n')
        expectFastForwardOnly()
    })

    test('connect leaves a master branch and a tag in place and copies versions to main', async () => {
        await save('One')
        const local = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        foreignCommit(bare, path.join(tmp, 'master-only'), 'master')
        const master = bareRef(bare, 'refs/heads/master')
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('up-to-date')
        expect(bareMain(bare)).toBe(local)
        expect(bareRef(bare, 'refs/heads/master')).toBe(master)
        expectFastForwardOnly()

        await sync.disconnect()
        const tagged = path.join(tmp, 'tagged.git')
        makeBare(tagged)
        const work = path.join(tmp, 'tagged')
        foreignCommit(tagged, work, 'scratch')
        execFileSync('git', ['--git-dir', tagged, 'tag', 'v1', 'refs/heads/scratch'], { env: cleanEnv() })
        execFileSync('git', ['--git-dir', tagged, 'update-ref', '-d', 'refs/heads/scratch'], { env: cleanEnv() })
        const taggedStatus = await sync.connect({ repo: `file://${tagged}`, token: TOKEN }, WS)
        expect(taggedStatus.state).toBe('up-to-date')
        expect(bareMain(tagged)).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
        expect(bareRef(tagged, 'refs/tags/v1')).toBeTruthy()
        expectFastForwardOnly()
    })

    test('connect refuses a path it would replace, and saves nothing', async () => {
        await save('One')
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        foreignCommit(bare, path.join(tmp, 'elsewhere'), 'main', { [folder]: 'not the version\n' })
        const foreign = bareMain(bare)
        const calls = gitCalls.length
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('never overwrites GitHub')
        })
        expect(bareMain(bare)).toBe(foreign)
        expect(bareFile(bare, foreign!, folder)).toBe('not the version\n')
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
        expect((await sync.status()).connected).toBe(false)
        expect(credentialRows.size).toBe(0)
        expect(gitCalls.slice(calls).some((call) => call.args[0] === 'push')).toBe(false)
    })

    test('a readme that differs only by case is kept, and a second one is not added', async () => {
        await save('One')
        const work = path.join(tmp, 'readme-case')
        fs.mkdirSync(work)
        const env = cleanEnv({
            GIT_AUTHOR_NAME: 'someone',
            GIT_AUTHOR_EMAIL: 'someone@example.invalid',
            GIT_COMMITTER_NAME: 'someone',
            GIT_COMMITTER_EMAIL: 'someone@example.invalid'
        })
        execFileSync('git', ['init', '-q'], { cwd: work, env })
        fs.writeFileSync(path.join(work, 'readme.md'), '# already there\n')
        execFileSync('git', ['add', 'readme.md'], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '-m', 'Readme'], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/main'], { cwd: work, env })
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const tip = bareMain(bare)!
        expect(status.state).toBe('up-to-date')
        const names = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', tip], {
            encoding: 'utf8',
            env: cleanEnv()
        })
        expect(names.split('\n')).toContain('readme.md')
        expect(names.split('\n')).not.toContain('README.md')
        expect(bareFile(bare, tip, 'readme.md')).toBe('# already there\n')
        expectFastForwardOnly()
    })

    test('a file where a version needs a directory is refused and GitHub is unchanged', async () => {
        await save('One')
        foreignCommit(bare, path.join(tmp, 'file-dir'), 'main', { flows: 'not a directory\n' })
        const foreign = bareMain(bare)
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('already has flows, which this copy would replace')
        })
        expect(bareMain(bare)).toBe(foreign)
        expect(bareFile(bare, foreign!, 'flows')).toBe('not a directory\n')
        expect((await sync.status()).connected).toBe(false)
    })

    test('connect refuses a repository it cannot reach, and saves nothing', async () => {
        await save('One')
        await expect(sync.connect({ repo: `file://${tmp}/missing.git`, token: TOKEN }, WS)).rejects.toMatchObject({ status: 400 })
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
        expectTokenNowhere()
    })

    test('reconnecting to a repository this server copied to before copies only what is new', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)
        const disconnected = await sync.disconnect()
        expect(disconnected).toMatchObject({ connected: false, state: 'not-connected' })
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
        // Disconnect leaves GitHub as it was.
        expect(bareMain(bare)).toBe(first)
        const sha = await save('Two')
        await settle()
        expect(bareMain(bare)).toBe(first)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('up-to-date')
        expect(bareMain(bare)).toBe(sha)
    })

    test('secret-shaped text already in history is never copied', async () => {
        await save('One')
        // A version written around the commit-time check, as an older release might have.
        const dir = versionsDir()
        fs.writeFileSync(path.join(dir, 'flows', 'leak.txt'), `key ${['sk', 'a'.repeat(24)].join('-')}\n`)
        await runGit(dir, ['add', '-A'])
        await runGit(dir, ['commit', '-q', '--no-verify', '-m', 'old version'], {
            GIT_AUTHOR_NAME: 'cuttlely',
            GIT_AUTHOR_EMAIL: 'system@versions.local',
            GIT_COMMITTER_NAME: 'cuttlely',
            GIT_COMMITTER_EMAIL: 'system@versions.local'
        })
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('stopped')
        const shortId = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim().slice(0, 7)
        expect(status.message).toBe(
            `Not copied to GitHub: version ${shortId} has secret-shaped text (sk) in flows/leak.txt. Nothing was copied.`
        )
        expect(bareMain(bare)).toBeNull()
    })

    test('secret-shaped text in a version title is never copied', async () => {
        await save('One')
        // A deleted flow's name is only in its last version's title and trailer, not in a file.
        const leaked = ['sk', 'b'.repeat(24)].join('-')
        await recordFlowDeletion({ id: ID, name: `Old ${leaked}` }, null)
        await flushVersions()
        expect(plainGit(versionsDir(), 'log', '-1', '--format=%B')).toContain(leaked)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('stopped')
        const shortId = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim().slice(0, 7)
        expect(status.message).toBe(
            `Not copied to GitHub: version ${shortId} has secret-shaped text (sk) in its title or details. Nothing was copied.`
        )
        expect(bareMain(bare)).toBeNull()
    })

    test('a secret in a version far back in a long history is still found', async () => {
        await save('One')
        const dir = versionsDir()
        const env = {
            GIT_AUTHOR_NAME: 'cuttlely',
            GIT_AUTHOR_EMAIL: 'system@versions.local',
            GIT_COMMITTER_NAME: 'cuttlely',
            GIT_COMMITTER_EMAIL: 'system@versions.local'
        }
        // 120 versions: the secret is in one of the last.
        for (let i = 0; i < 120; i++) {
            const text = i === 110 ? `key ${['sk', 'c'.repeat(24)].join('-')}\n` : `note ${i}\n`
            fs.writeFileSync(path.join(dir, 'flows', 'notes.txt'), text)
            await runGit(dir, ['add', '-A'])
            await runGit(dir, ['commit', '-q', '--no-verify', '-m', `note ${i}`], env)
        }
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('secret-shaped text (sk) in flows/notes.txt')
        expect(bareMain(bare)).toBeNull()
    })

    test('an added line that itself starts with ++ is still scanned', async () => {
        await save('One')
        const dir = versionsDir()
        // Git shows this added line as "+++ key ...", which looks like a file header.
        fs.writeFileSync(path.join(dir, 'flows', 'plus.txt'), `first\n++ key ${['sk', 'e'.repeat(24)].join('-')}\n`)
        await runGit(dir, ['add', '-A'])
        await runGit(dir, ['commit', '-q', '--no-verify', '-m', 'plus'], {
            GIT_AUTHOR_NAME: 'cuttlely',
            GIT_AUTHOR_EMAIL: 'system@versions.local',
            GIT_COMMITTER_NAME: 'cuttlely',
            GIT_COMMITTER_EMAIL: 'system@versions.local'
        })
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('secret-shaped text (sk) in flows/plus.txt')
        expect(bareMain(bare)).toBeNull()
    })

    test('a version larger than any output buffer is still scanned to the end', async () => {
        await save('One')
        const dir = versionsDir()
        // About 70 MB of added lines, past runGit's 64 MiB buffer, with the secret on the last line.
        const line = `${'x'.repeat(99)}\n`
        const fd = fs.openSync(path.join(dir, 'flows', 'big.txt'), 'w')
        const block = line.repeat(10_000)
        for (let i = 0; i < 70; i++) fs.writeSync(fd, block)
        fs.writeSync(fd, `key ${['sk', 'd'.repeat(24)].join('-')}\n`)
        fs.closeSync(fd)
        await runGit(dir, ['add', '-A'])
        await runGit(dir, ['commit', '-q', '--no-verify', '-m', 'big'], {
            GIT_AUTHOR_NAME: 'cuttlely',
            GIT_AUTHOR_EMAIL: 'system@versions.local',
            GIT_COMMITTER_NAME: 'cuttlely',
            GIT_COMMITTER_EMAIL: 'system@versions.local'
        })
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('secret-shaped text (sk) in flows/big.txt')
        expect(bareMain(bare)).toBeNull()
    }, 120_000)

    test('disconnecting while a copy is being checked stops that copy before it starts', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const copied = bareMain(bare)
        const scan = (sync as any).scanRange.bind(sync)
        ;(sync as any).scanRange = async (base: string | null, head: string) => {
            await sync.disconnect()
            return scan(base, head)
        }
        const pushes = () => gitCalls.filter((call) => call.args.includes('push')).length
        const before = pushes()
        await save('Two')
        await settle()
        expect(pushes()).toBe(before)
        expect(bareMain(bare)).toBe(copied)
        expect((await sync.status()).connected).toBe(false)
    })

    test('an unexpected error while copying retries later instead of waiting forever', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        ;(sync as any).scanRange = async () => {
            throw new Error('maxBuffer length exceeded')
        }
        await save('Two')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('retrying')
        expect(status.message).toContain('Something went wrong while copying to GitHub.')
        expect(status.nextTryAt).toEqual(expect.any(String))
    })

    test('connect can use a GitHub credential already in Credentials, and makes no new one', async () => {
        credentialRows.set('cred-9', { id: 'cred-9', name: 'Team GitHub', token: TOKEN, workspaceId: WS })
        const sha = await save('One')
        const status = await sync.connect({ repo: `file://${bare}`, credentialId: 'cred-9' }, WS)
        expect(status).toMatchObject({ state: 'up-to-date', credential: { id: 'cred-9', name: 'Team GitHub' } })
        expect(bareMain(bare)).toBe(sha)
        expect(credentialRows.size).toBe(1)
        expectTokenNowhere()
    })

    test('a credential from another workspace is refused', async () => {
        credentialRows.set('cred-9', { id: 'cred-9', name: 'Team GitHub', token: TOKEN, workspaceId: 'ws-other' })
        await save('One')
        await expect(sync.connect({ repo: `file://${bare}`, credentialId: 'cred-9' }, WS)).rejects.toMatchObject({ status: 404 })
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
    })

    test('a pasted token gets the name the owner typed', async () => {
        await save('One')
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN, credentialName: 'Flows backup' }, WS)
        expect(status.credential).toEqual({ id: 'cred-1', name: 'Flows backup' })
    })

    test('no credential is made when the check fails', async () => {
        await save('One')
        await expect(sync.connect({ repo: `file://${tmp}/missing.git`, token: TOKEN }, WS)).rejects.toMatchObject({ status: 400 })
        expect(credentialRows.size).toBe(0)
    })

    test('a changed token in Credentials is used on the next copy', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const rotated = `${TOKEN}-rotated`
        credentialRows.get('cred-1')!.token = rotated
        const config = await sync.config()
        expect(config?.token).toBe(rotated)
    })

    test('a deleted credential stops copying with a plain message', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        credentialRows.delete('cred-1')
        await save('Two')
        await settle()
        const status = await sync.status()
        expect(status).toMatchObject({ connected: true, state: 'stopped', credential: { id: 'cred-1' } })
        expect(status.message).toContain('no longer in Credentials')
    })

    test('the server start copies what was saved while offline', async () => {
        const sha = await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const away = `${bare}-away`
        fs.renameSync(bare, away)
        const later = await save('Two')
        await settle()
        fs.renameSync(away, bare)
        expect(bareMain(bare)).toBe(sha)
        sync.stop()
        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await settle()
        expect(bareMain(bare)).toBe(later)
    })

    test('a credential with no token asks for one', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        credentialRows.get('cred-1')!.token = ''
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('has no access token')
    })

    test('with history off there is nothing to copy and connect is refused', async () => {
        process.env.CUTTLELY_VERSIONS = 'off'
        expect(await sync.status()).toMatchObject({ enabled: false, state: 'off' })
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({ status: 409 })
    })

    test('Try again with nothing connected is a clear error', async () => {
        await expect(sync.tryNow()).rejects.toMatchObject({ status: 409, message: 'GitHub is not connected.' })
    })
})

describe('selected repository branch', () => {
    test('copies and subsequent saves use the selected slash branch after restart, leaving main untouched', async () => {
        await save('First')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN, branch: 'teams/versions' }, WS)
        expect(bareMain(bare)).toBeNull()
        const first = bareRef(bare, 'refs/heads/teams/versions')
        expect(first).not.toBeNull()
        expect(await sync.status()).toMatchObject({ branch: 'teams/versions', state: 'up-to-date' })
        sync.stop()
        // This test replaces an instance in-process; a real restart cannot leave its old worker alive.
        await sync.idle()
        sync.stop()
        sync = makeSync()
        setGithubForTests(sync)
        // Match server startup: without start(), status() can launch a late first poll during reconnect.
        sync.start()
        await save('Second')
        await sync.tryNow()
        expect(bareRef(bare, 'refs/heads/teams/versions')).not.toBe(first)
        expect(bareMain(bare)).toBeNull()
        await sync.disconnect()
        await sync.setEnvironment('prod')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN, branch: 'teams/versions' }, WS)
        expect(await sync.status()).toMatchObject({ branch: 'teams/versions', role: 'read' })
        expect(await runGit(getStore().dir, ['rev-parse', 'refs/versions/incoming'])).toMatchObject({
            stdout: bareRef(bare, 'refs/heads/teams/versions') + '\n'
        })
        expectTokenNowhere()
    })

    test('copies to an existing non-default branch without advancing main', async () => {
        foreignCommit(bare, path.join(tmp, 'seed-main'), 'main', { 'README.md': 'Existing project\n' })
        const main = bareMain(bare)
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/teams/versions', main!], { env: cleanEnv() })
        await save('First')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN, branch: 'teams/versions' }, WS)
        expect(bareMain(bare)).toBe(main)
        expect(bareRef(bare, 'refs/heads/teams/versions')).not.toBe(main)
        expect(bareFile(bare, 'refs/heads/teams/versions', 'README.md')).toBe('Existing project\n')
        expect(await sync.status()).toMatchObject({ state: 'up-to-date' })
    })

    test('a missing selected branch on an existing repository is refused without saving a connection', async () => {
        await save('First')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const main = bareMain(bare)
        await sync.disconnect()
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN, branch: 'missing' }, WS)).rejects.toMatchObject({ status: 409 })
        expect(sync.isConnected()).toBe(false)
        expect(bareMain(bare)).toBe(main)
    })

    test.each(['', '-main', 'a:b', 'a..b', 'a\\b', 'a b', 'a/.hidden', 'a.lock/b', 'a/', 'a@{b', 'a?b', 'a[b'])(
        'refuses unsafe branch %s',
        async (branch) => {
            expect(validGithubBranch(branch)).toBe(false)
            await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN, branch }, WS)).rejects.toMatchObject({ status: 400 })
            expect(gitCalls).toHaveLength(0)
        }
    )
})

describe('picking or creating a repository', () => {
    function stubFetch(routes: Record<string, { status: number; body: unknown }>) {
        const calls: { url: string; init: any }[] = []
        const fetchStub = (async (url: string, init: any) => {
            calls.push({ url, init })
            const key = `${init?.method || 'GET'} ${String(url).replace('https://api.github.com', '')}`
            const hit = routes[key] || { status: 404, body: { message: 'Not Found' } }
            return { status: hit.status, json: async () => hit.body } as any
        }) as unknown as typeof fetch
        return { fetchStub, calls }
    }

    test('lists all branch pages, including protected and slash names, using repository default metadata', async () => {
        const { fetchStub, calls } = stubFetch({
            'GET /repos/acme/flows': { status: 200, body: { default_branch: 'trunk' } },
            'GET /repos/acme/flows/branches?per_page=100&page=1': {
                status: 200,
                body: Array.from({ length: 100 }, (_, i) => ({ name: `team/branch-${i}`, protected: i === 0 }))
            },
            'GET /repos/acme/flows/branches?per_page=100&page=2': { status: 200, body: [{ name: 'trunk', protected: true }] }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        const list = await sync.listBranches({ repo: 'acme/flows', token: TOKEN }, WS)
        expect(list.defaultBranch).toBe('trunk')
        expect(list.branches).toHaveLength(101)
        expect(list.branches[0]).toEqual({ name: 'team/branch-0', protected: true })
        for (const call of calls) {
            expect(call.init.redirect).toBe('manual')
            expect(call.url).not.toContain(TOKEN)
        }
    })

    test('empty repositories return their default branch, and denied branch listing fails', async () => {
        const routes = {
            'GET /repos/acme/flows': { status: 200, body: { default_branch: 'trunk' } },
            'GET /repos/acme/flows/branches?per_page=100&page=1': { status: 200, body: [] }
        }
        const { fetchStub } = stubFetch(routes)
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        expect(await sync.listBranches({ repo: 'acme/flows', token: TOKEN }, WS)).toEqual({ defaultBranch: 'trunk', branches: [] })
        routes['GET /repos/acme/flows/branches?per_page=100&page=1'] = { status: 403, body: [] }
        await expect(sync.listBranches({ repo: 'acme/flows', token: TOKEN }, WS)).rejects.toMatchObject({ status: 400 })
    })

    test('lists the repositories the token can write to, with empty ones marked', async () => {
        const { fetchStub, calls } = stubFetch({
            'GET /user': { status: 200, body: { login: 'acme-bot' } },
            'GET /user/repos?per_page=100&page=1&sort=pushed&affiliation=owner,collaborator,organization_member': {
                status: 200,
                body: [
                    { full_name: 'acme/flows', private: true, size: 0, pushed_at: null, permissions: { push: true } },
                    { full_name: 'acme/site', private: false, size: 120, pushed_at: '2026-10-01T00:00:00Z', permissions: { push: true } },
                    { full_name: 'acme/read-only', private: true, size: 5, permissions: { push: false } },
                    { full_name: 'acme/old', private: true, size: 5, archived: true, permissions: { push: true } }
                ]
            }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        const list = await sync.listRepos({ token: TOKEN }, WS)
        expect(list).toEqual({
            account: 'acme-bot',
            repos: [
                { repo: 'acme/flows', private: true, empty: true, pushedAt: null },
                { repo: 'acme/site', private: false, empty: false, pushedAt: '2026-10-01T00:00:00Z' }
            ]
        })
        expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`)
        expect(calls[0].init.redirect).toBe('manual')
        expect(calls[0].url).toBe('https://api.github.com/user')
        for (const call of calls) expect(call.url).not.toContain(TOKEN)
        expect(JSON.stringify(warnings)).not.toContain(TOKEN)
    })

    test('on Prod, a repository the token can only read is listed too, and no repository is created', async () => {
        const { fetchStub, calls } = stubFetch({
            'GET /user': { status: 200, body: { login: 'acme-bot' } },
            'GET /user/repos?per_page=100&page=1&sort=pushed&affiliation=owner,collaborator,organization_member': {
                status: 200,
                body: [
                    { full_name: 'acme/flows', private: true, size: 7, pushed_at: null, permissions: { push: false } },
                    { full_name: 'acme/old', private: true, size: 5, archived: true, permissions: { push: false } }
                ]
            }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        await sync.setEnvironment('prod')
        expect((await sync.listRepos({ token: TOKEN }, WS)).repos.map((r) => r.repo)).toEqual(['acme/flows'])
        const before = calls.length
        await expect(sync.createRepo({ token: TOKEN, name: 'cuttlely-flows' }, WS)).rejects.toMatchObject({
            status: 409,
            message: 'Pick the repository your Dev server copies to. A new one has nothing for this server to read.'
        })
        expect(calls.length).toBe(before)
    })

    test('a middle environment is told to use the previous environment, and Prod names Staging', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync.stop()
        sync = makeSync({ fetch: (async () => ({ status: 500, json: async () => ({}) })) as unknown as typeof fetch })
        await sync.setEnvironment('staging', chain)
        await expect(sync.createRepo({ token: TOKEN, name: 'cuttlely-flows' }, WS)).rejects.toMatchObject({
            status: 409,
            message: 'Pick the repository your Dev server copies to. A new one has nothing for this server to read.'
        })
        await sync.setEnvironment('prod', chain)
        await expect(sync.createRepo({ token: TOKEN, name: 'cuttlely-flows' }, WS)).rejects.toMatchObject({
            status: 409,
            message: 'Pick the repository your Staging server copies to. A new one has nothing for this server to read.'
        })
    })

    test('reads every page of repositories', async () => {
        const page = (n: number, count: number) =>
            Array.from({ length: count }, (_, i) => ({ full_name: `acme/r${n}-${i}`, private: true, size: 1, permissions: { push: true } }))
        const q = (n: number) => `GET /user/repos?per_page=100&page=${n}&sort=pushed&affiliation=owner,collaborator,organization_member`
        const { fetchStub, calls } = stubFetch({
            'GET /user': { status: 200, body: { login: 'acme-bot' } },
            [q(1)]: { status: 200, body: page(1, 100) },
            [q(2)]: { status: 200, body: page(2, 1) }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        const list = await sync.listRepos({ token: TOKEN }, WS)
        expect(list.repos).toHaveLength(101)
        expect(list.repos[100].repo).toBe('acme/r2-0')
        expect(calls).toHaveLength(3)
    })

    test('a token GitHub refuses is a plain message', async () => {
        const { fetchStub } = stubFetch({ 'GET /user': { status: 401, body: { message: 'Bad credentials' } } })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        await expect(sync.listRepos({ token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: expect.stringContaining('did not accept this token')
        })
    })

    test('GitHub out of reach is a plain message', async () => {
        sync.stop()
        sync = makeSync({
            fetch: (async () => {
                throw new Error('getaddrinfo ENOTFOUND api.github.com')
            }) as unknown as typeof fetch
        })
        await expect(sync.listRepos({ token: TOKEN }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('Could not reach GitHub')
        })
    })

    test('lists with a saved GitHub credential instead of a pasted token', async () => {
        credentialRows.set('cred-9', { id: 'cred-9', name: 'Team GitHub', token: TOKEN, workspaceId: WS })
        const { fetchStub, calls } = stubFetch({
            'GET /user': { status: 200, body: { login: 'acme-bot' } },
            'GET /user/repos?per_page=100&page=1&sort=pushed&affiliation=owner,collaborator,organization_member': { status: 200, body: [] }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        expect(await sync.listRepos({ credentialId: 'cred-9' }, WS)).toEqual({ account: 'acme-bot', repos: [] })
        expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`)
    })

    test('creates a private, empty repository', async () => {
        const { fetchStub, calls } = stubFetch({
            'POST /user/repos': { status: 201, body: { full_name: 'acme-bot/cuttlely-flows', private: true } }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        expect(await sync.createRepo({ token: TOKEN, name: 'cuttlely-flows' }, WS)).toEqual({
            repo: 'acme-bot/cuttlely-flows',
            private: true,
            empty: true,
            pushedAt: null
        })
        expect(JSON.parse(calls[0].init.body)).toMatchObject({ name: 'cuttlely-flows', private: true, auto_init: false })
    })

    test.each([
        [422, 409, 'already have a repository'],
        [403, 400, 'cannot create repositories'],
        [401, 400, 'did not accept this token']
    ])('create answered %s is %s with a plain message', async (github, status, text) => {
        const { fetchStub } = stubFetch({ 'POST /user/repos': { status: github, body: {} } })
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        await expect(sync.createRepo({ token: TOKEN, name: 'cuttlely-flows' }, WS)).rejects.toMatchObject({
            status,
            message: expect.stringContaining(text)
        })
    })

    test('a repository name is checked before GitHub is asked', async () => {
        const { fetchStub, calls } = stubFetch({})
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        await expect(sync.createRepo({ token: TOKEN, name: 'two words' }, WS)).rejects.toMatchObject({ status: 400 })
        expect(calls).toEqual([])
    })
})

describe('Dev or Prod label', () => {
    test('is saved outside the history files and shows in the status', async () => {
        await save('One')
        expect((await sync.status()).environment).toBeNull()
        expect((await sync.setEnvironment('prod')).environment).toBe('prod')
        expect((await sync.status()).environment).toBe('prod')
        expect(plainGit(versionsDir(), 'status', '--porcelain').trim()).toBe('')
        expect((await sync.setEnvironment('dev')).environment).toBe('dev')
        expect((await sync.setEnvironment(null)).environment).toBeNull()
        await expect(sync.setEnvironment('staging')).rejects.toMatchObject({ status: 400, message: 'Pick Dev or Prod.' })
    })

    test('a saved Dev or Prod label stays the old file and loads as dev then prod', async () => {
        await sync.setEnvironment('prod')
        const file = path.join(versionsDir(), '.git', 'versions-environment.json')
        expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ environment: 'prod' })
        expect(sync.environments()).toEqual([
            { name: 'dev', branch: 'main', server: 'dev' },
            { name: 'prod', branch: 'main', server: 'prod' }
        ])
        expect((await sync.status()).promotes).toBe(true)
    })

    test('an ordered list is saved beside the server identity', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const status = await sync.setEnvironment('staging', chain)
        expect(status.environment).toBe('staging')
        expect(status.environments.map((item) => item.server)).toEqual(['dev', 'staging', 'prod'])
        expect(status.promotes).toBe(true)
        expect(status.role).toBe('copy')
        const file = path.join(versionsDir(), '.git', 'versions-environment.json')
        expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ environment: 'staging', environments: chain })
        await expect(sync.setEnvironment('nope')).rejects.toMatchObject({ status: 400, message: 'Pick an environment from the list.' })
        expect((await sync.setEnvironment('prod')).environment).toBe('prod')
        expect((await sync.status()).role).toBe('read')
    })

    test('a truncated environment file does not publish as the Dev and Prod pair', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await sync.setEnvironment('staging', chain)
        await save('One')
        seedRecordedVersions('refs/heads/main', chain)
        const seededMain = bareMain(bare)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const stagingRef = execFileSync('git', ['--git-dir', bare, 'rev-parse', 'refs/heads/staging'], {
            encoding: 'utf8',
            env: cleanEnv()
        }).trim()
        const pushes = gitCalls.filter((call) => call.args[0] === 'push').length
        fs.writeFileSync(path.join(versionsDir(), '.git', 'versions-environment.json'), '{')
        await save('Two')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('could not be read')
        expect(sync.environment()).toBeNull()
        expect(sync.environments()).toEqual([])
        expect(gitCalls.filter((call) => call.args[0] === 'push').length).toBe(pushes)
        expect(bareMain(bare)).toBe(seededMain)
        expect(
            execFileSync('git', ['--git-dir', bare, 'rev-parse', 'refs/heads/staging'], { encoding: 'utf8', env: cleanEnv() }).trim()
        ).toBe(stagingRef)
    })

    test('a stopped copy on a middle environment is not retried by the next read', async () => {
        sync.stop()
        sync = makeSync({ checkEveryMs: 40 })
        setGithubForTests(sync)
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await sync.setEnvironment('staging', chain)
        await save('One')
        seedRecordedVersions('refs/heads/main', chain)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const work = path.join(tmp, 'elsewhere')
        fs.mkdirSync(work)
        const env = cleanEnv({
            GIT_AUTHOR_NAME: 'someone',
            GIT_AUTHOR_EMAIL: 'someone@example.invalid',
            GIT_COMMITTER_NAME: 'someone',
            GIT_COMMITTER_EMAIL: 'someone@example.invalid'
        })
        execFileSync('git', ['clone', '-q', '-b', 'staging', `file://${bare}`, '.'], { cwd: work, env })
        const blocked = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}/flow.json`
        fs.writeFileSync(path.join(work, ...blocked.split('/')), 'already here\n')
        execFileSync('git', ['add', '-A'], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '-m', 'A different file'], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/staging'], { cwd: work, env })
        await save('Two')
        await settle()
        let stopped = await sync.status()
        // status() can overlap the next poll and report copying. Wait for that copy to finish.
        for (let attempt = 0; stopped.state === 'copying' && attempt < 20; attempt += 1) {
            await sync.idle()
            stopped = await sync.status()
        }
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain('never overwrites GitHub')
        const kept = execFileSync('git', ['--git-dir', bare, 'rev-parse', 'refs/heads/staging'], {
            encoding: 'utf8',
            env: cleanEnv()
        }).trim()
        const pushes = gitCalls.filter((call) => call.args[0] === 'push').length
        const fetches = gitCalls.filter((call) => call.args[0] === 'fetch').length
        await new Promise((resolve) => setTimeout(resolve, 80))
        await sync.idle()
        // Stop the next poll before reading status, so the assertion does not land mid-read.
        sync.stop()
        await sync.idle()
        expect(gitCalls.filter((call) => call.args[0] === 'push').length).toBe(pushes)
        expect(gitCalls.filter((call) => call.args[0] === 'fetch').length).toBeGreaterThan(fetches)
        expect((await sync.status()).state).toBe('stopped')
        expect((await sync.status()).message).toContain('never overwrites GitHub')
        let settled = await sync.tryNow()
        // status() can overlap the next poll and report copying. Wait for that copy to finish.
        // Do not stop the timer: a tryNow that never leaves copying has to fail this assertion.
        for (let attempt = 0; settled.state === 'copying' && attempt < 20; attempt += 1) {
            await sync.idle()
            settled = await sync.status()
        }
        expect(gitCalls.filter((call) => call.args[0] === 'push').length).toBe(pushes)
        expect(settled.state).toBe('stopped')
        expect(settled.message).toContain('already has')
        expect(
            execFileSync('git', ['--git-dir', bare, 'rev-parse', 'refs/heads/staging'], { encoding: 'utf8', env: cleanEnv() }).trim()
        ).toBe(kept)
    })

    test('a bad environment file stays connected and can be saved again', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await sync.setEnvironment('prod', chain)
        await save('One')
        await flushVersions()
        seedRecordedVersions('refs/heads/staging', chain)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        fs.writeFileSync(path.join(versionsDir(), '.git', 'versions-environment.json'), '{')
        const status = await sync.status()
        expect(status.connected).toBe(true)
        expect(status.repo).toBe(`file://${bare}`)
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('could not be read')
        const saved = await sync.setEnvironment('staging', chain)
        expect(saved.environment).toBe('staging')
        expect(saved.connected).toBe(true)
        expect(saved.state).not.toBe('stopped')
    })

    test('a list change during a credential read or a fetch does not use main', async () => {
        const chain = [
            { name: 'Dev', branch: 'dev', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const roleFile = path.join(versionsDir(), '.git', 'versions-environment.json')
        let mode: 'off' | 'get' | 'fetch' = 'off'
        sync.stop()
        sync = makeSync({
            checkEveryMs: 60_000,
            credentials: {
                async get(id: string, workspaceId: string) {
                    if (mode === 'get') fs.writeFileSync(roleFile, '{')
                    return credentialStore.get(id, workspaceId)
                },
                create: (input) => credentialStore.create(input)
            },
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (mode === 'fetch' && args[0] === 'fetch') fs.writeFileSync(roleFile, '{')
            }
        })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        seedRecordedVersions('refs/heads/dev', chain)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const touchesMain = (call: { args: string[] }) => call.args.some((arg) => arg.includes('refs/heads/main'))
        mode = 'get'
        const mark = gitCalls.length
        await save('Two')
        await settle()
        expect((await sync.status()).state).toBe('stopped')
        expect(gitCalls.slice(mark).some(touchesMain)).toBe(false)
        expect(gitCalls.slice(mark).some((call) => call.args[0] === 'push' || call.args[0] === 'fetch')).toBe(false)
        mode = 'off'
        await sync.setEnvironment('staging', chain)
        mode = 'fetch'
        const again = gitCalls.length
        await sync.sync()
        await sync.idle()
        const during = gitCalls.slice(again)
        expect(during.some((call) => call.args[0] === 'fetch' && call.args.some((arg) => arg.includes('refs/heads/dev')))).toBe(true)
        expect(during.some(touchesMain)).toBe(false)
        expect(during.some((call) => call.args[0] === 'push' && call.args.some((arg) => arg.includes('refs/heads/')))).toBe(false)
    })

    test('a reader stops when the publisher recorded a different environment list', async () => {
        const three = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await sync.setEnvironment('dev', three)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareMain(bare)).toBeTruthy()
        await sync.disconnect()
        await sync.setEnvironment('prod', [
            { name: 'dev', branch: 'main', server: 'dev' },
            { name: 'prod', branch: 'main', server: 'prod' }
        ])
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('same list')
        let incoming = ''
        try {
            incoming = plainGit(versionsDir(), 'rev-parse', '--verify', '-q', 'refs/versions/incoming')
        } catch {
            incoming = ''
        }
        expect(incoming.trim()).toBe('')
    })

    test('two publishers both record the environment list, and the second publish retries into a fast-forward', async () => {
        const chain = [
            { name: 'Dev', branch: 'dev', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const devDir = versionsDir()
        const devStore = new VersionStore(devDir)
        sync.stop()
        sync = makeSync({ store: () => devStore, checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const devHead = plainGit(devDir, 'rev-parse', 'HEAD').trim()
        expect(remoteNote(bare, devHead, path.join(tmp, 'note-dev'))).toBe(environmentListFingerprint(chain))

        const stagingDir = path.join(tmp, 'staging-versions')
        process.env.CUTTLELY_VERSIONS_DIR = stagingDir
        resetForTests()
        await save('Two')
        const stagingStore = new VersionStore(stagingDir)
        let notesPushes = 0
        const staging = makeSync({
            store: () => stagingStore,
            checkEveryMs: 60_000,
            retryMs: [60_000],
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (args[0] === 'push' && args.some((arg) => arg.includes('refs/notes/commits'))) {
                    notesPushes += 1
                    if (notesPushes === 1) {
                        const racer = path.join(tmp, 'notes-racer')
                        fs.mkdirSync(racer, { recursive: true })
                        const envGit = noteAuthorEnv()
                        execFileSync('git', ['init', '-q'], { cwd: racer, env: envGit })
                        execFileSync('git', ['fetch', '-q', `file://${bare}`, 'refs/notes/commits:refs/notes/commits'], {
                            cwd: racer,
                            env: envGit
                        })
                        execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'racer'], { cwd: racer, env: envGit })
                        const raced = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: racer, env: envGit, encoding: 'utf8' }).trim()
                        execFileSync('git', ['notes', 'add', '-m', 'racer-note', raced], { cwd: racer, env: envGit })
                        execFileSync('git', ['push', '-q', `file://${bare}`, 'refs/notes/commits:refs/notes/commits'], {
                            cwd: racer,
                            env: envGit
                        })
                    }
                }
            }
        })
        await staging.setEnvironment('staging', chain)
        const status = await staging.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const stagingHead = plainGit(stagingDir, 'rev-parse', 'HEAD').trim()
        expect(notesPushes).toBeGreaterThan(1)
        expect(status.state).toBe('up-to-date')
        const fingerprint = environmentListFingerprint(chain)
        expect(remoteNote(bare, devHead, path.join(tmp, 'note-both-dev'))).toBe(fingerprint)
        expect(remoteNote(bare, stagingHead, path.join(tmp, 'note-both-staging'))).toBe(fingerprint)
        const notePushes = gitCalls.filter((call) => call.args[0] === 'push' && call.args.some((arg) => arg.includes('refs/notes/commits')))
        expect(notePushes.length).toBeGreaterThan(1)
        for (const call of notePushes) {
            expect(call.args).not.toContain('--force')
            expect(call.args.some((arg) => arg.startsWith('+'))).toBe(false)
        }
        staging.stop()
    })

    test('a reader uses the latest copied version note below a later GitHub commit', async () => {
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const noted = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        await sync.disconnect()
        await sync.setEnvironment('prod')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(noted)
        foreignCommit(bare, path.join(tmp, 'extra'), 'main')
        const descendant = bareMain(bare)!
        expect(descendant).not.toBe(noted)
        await sync.sync()
        await sync.idle()
        const status = await sync.status()
        expect(status.state).toBe('up-to-date')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(descendant)

        await sync.disconnect()
        const reconnected = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(reconnected.state).toBe('up-to-date')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(descendant)
    })

    test('a reader does not install a branch reset behind this server latest copy', async () => {
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        expect(bareMain(bare)).not.toBe(first)

        await sync.disconnect()
        await sync.setEnvironment('prod')
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)

        expect(status.state).toBe('stopped')
        expect(status.message).toContain('not the history this server has')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBeNull()
        expect(bareMain(bare)).toBe(first)
    })

    test('a notes fetch that cannot reach the repository stops, then succeeds on retry', async () => {
        const hidden = path.join(tmp, 'remote-hidden.git')
        let failNotes = false
        sync.stop()
        sync = makeSync({
            checkEveryMs: 60_000,
            retryMs: [60_000],
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (failNotes && args[0] === 'fetch' && args.some((arg) => arg.includes('refs/notes/commits'))) {
                    fs.renameSync(bare, hidden)
                    fs.mkdirSync(bare)
                }
            }
        })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        await sync.disconnect()
        await sync.setEnvironment('prod')
        failNotes = true
        const stopped = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(stopped.state).toBe('retrying')
        expect(stopped.state).not.toBe('up-to-date')
        expect(bareRef(hidden, 'refs/heads/main')).toBe(head)
        let incoming = ''
        try {
            incoming = plainGit(versionsDir(), 'rev-parse', '--verify', '-q', 'refs/versions/incoming')
        } catch {
            incoming = ''
        }
        expect(incoming.trim()).toBe('')
        failNotes = false
        fs.rmSync(bare, { recursive: true, force: true })
        fs.renameSync(hidden, bare)
        await sync.sync()
        await sync.idle()
        const status = await sync.status()
        expect(status.state).toBe('up-to-date')
        expect(plainGit(versionsDir(), 'rev-parse', 'refs/versions/incoming').trim()).toBe(head)
    })

    test('Prod accepts a real version commit even when the repository has no environment-list record', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = bareMain(bare)
        expect(head).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
        expect(
            execFileSync('git', ['--git-dir', bare, 'log', '-1', '--format=%B', head!], { encoding: 'utf8', env: cleanEnv() })
        ).toContain('Version-Flow:')
        await sync.disconnect()
        execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', 'refs/notes/commits'], { env: cleanEnv() })
        expect(bareRef(bare, 'refs/notes/commits')).toBeNull()
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('prod')
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareRef(bare, 'refs/notes/commits')).toBeNull()
        expect(status.state).toBe('up-to-date')
        expect(plainGit(versionsDir(), 'rev-parse', 'refs/versions/incoming').trim()).toBe(head)
    })

    test('Prod refuses a repository whose history has no versions from Dev', async () => {
        foreignCommit(bare, path.join(tmp, 'readme-only'))
        const foreign = bareMain(bare)
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('prod')
        const calls = gitCalls.length
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('no versions from a Dev server')
        })
        expect(bareMain(bare)).toBe(foreign)
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
        expect(gitCalls.slice(calls).some((call) => call.args[0] === 'push')).toBe(false)
    })

    test('Prod Connect refuses a forged version envelope without a flow file', async () => {
        foreignCommit(
            bare,
            path.join(tmp, 'forged-connect'),
            'main',
            {},
            `Unrelated commit\n\nVersion-Flow: ${ID}\nVersion-Kind: save\nVersion-Name: Bakery helper`
        )
        const foreign = bareMain(bare)
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('prod')

        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('no versions from a Dev server')
        })
        expect(bareMain(bare)).toBe(foreign)
        expect(latestCopyTips()).toEqual([])
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBeNull()
    })

    test('Prod refuses a repository with only a Cuttlely history-start commit', async () => {
        await getStore().ensure()
        const start = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        expect(plainGit(versionsDir(), 'log', '-1', '--format=%ce', start).trim()).toBe('system@versions.local')
        expect(plainGit(versionsDir(), 'log', '-1', '--format=%B', start)).not.toContain('Version-Flow:')
        seedRemote('refs/heads/main')
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('prod')

        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('no versions from a Dev server')
        })
        expect(bareMain(bare)).toBe(start)
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
    })

    test('a named Dev server copies onto a README and the next server can read that copy', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        foreignCommit(bare, path.join(tmp, 'named-readme'), 'main', { LICENSE: 'keep\n' })
        const foreign = bareMain(bare)
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        const devHead = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        const copied = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const tip = bareMain(bare)
        expect(copied.state).toBe('up-to-date')
        expect(tip).not.toBe(devHead)
        expect(tip).not.toBe(foreign)
        expect(bareRef(bare, `${tip}^`)).toBe(foreign)
        expect(bareFile(bare, tip!, 'LICENSE')).toBe('keep\n')
        expect(remoteNote(bare, tip!, path.join(tmp, 'note-graft'))).toBe(environmentListFingerprint(chain))
        expectFastForwardOnly()

        const stagingDir = path.join(tmp, 'staging-graft')
        process.env.CUTTLELY_VERSIONS_DIR = stagingDir
        resetForTests()
        const staging = makeSync({
            store: () => new VersionStore(stagingDir),
            checkEveryMs: 60_000,
            retryMs: [60_000]
        })
        await staging.setEnvironment('staging', chain)
        const read = await staging.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(read.state).not.toBe('stopped')
        expect(refOf(stagingDir, 'refs/versions/incoming')).toBe(tip)
        expect(bareMain(bare)).toBe(tip)
        expect(bareFile(bare, tip!, 'LICENSE')).toBe('keep\n')
        staging.stop()
    })

    test('a named reader refuses an absent notes ref on a later poll', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const accepted = bareMain(bare)!

        const readerDir = path.join(tmp, 'named-reader-poll')
        const reader = makeSync({ store: () => new VersionStore(readerDir), checkEveryMs: 60_000, retryMs: [60_000] })
        await reader.setEnvironment('staging', chain)
        const connected = await reader.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(connected.state).toBe('up-to-date')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(accepted)

        await save('Two')
        await settle()
        const next = bareMain(bare)!
        expect(next).not.toBe(accepted)
        execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', 'refs/notes/commits'], { env: cleanEnv() })
        await reader.sync()
        await reader.idle()

        const stopped = await reader.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain('no environment list recorded')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(accepted)
        reader.stop()
    })

    test('a stale Prod list does not take new versions once any environment list is recorded', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const devDir = versionsDir()
        const devStore = new VersionStore(devDir)
        sync.stop()
        sync = makeSync({ store: () => devStore, checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareRef(bare, 'refs/notes/commits')).toBeTruthy()
        const first = bareMain(bare)
        await save('Two')
        await settle()
        const second = bareMain(bare)
        expect(second).not.toBe(first)

        const prodDir = path.join(tmp, 'prod-versions')
        process.env.CUTTLELY_VERSIONS_DIR = prodDir
        resetForTests()
        const prodStore = new VersionStore(prodDir)
        const prod = makeSync({ store: () => prodStore, checkEveryMs: 60_000, retryMs: [60_000] })
        await prod.setEnvironment('prod', [
            { name: 'dev', branch: 'main', server: 'dev' },
            { name: 'prod', branch: 'main', server: 'prod' }
        ])
        const status = await prod.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('same list')
        expect(refOf(prodDir, 'refs/versions/incoming')).toBeNull()
        process.env.CUTTLELY_VERSIONS_DIR = devDir
        await save('Three')
        await sync.sync()
        await sync.idle()
        expect(bareMain(bare)).not.toBe(second)
        await prod.sync()
        await prod.idle()
        expect((await prod.status()).state).toBe('stopped')
        expect(refOf(prodDir, 'refs/versions/incoming')).toBeNull()
        prod.stop()
    })

    test('a failed environment-list publish leaves the copy not up to date', async () => {
        const hook = path.join(bare, 'hooks', 'update')
        fs.mkdirSync(path.dirname(hook), { recursive: true })
        fs.writeFileSync(hook, '#!/bin/sh\nif [ "$1" = "refs/notes/commits" ]; then\n  echo "notes refused" >&2\n  exit 1\nfi\nexit 0\n', {
            mode: 0o755
        })
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await save('One')
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareMain(bare)).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
        expect(bareRef(bare, 'refs/notes/commits')).toBeNull()
        expect(status.state).not.toBe('up-to-date')
        expect(status.message).toContain('environment list')
        const notePushes = gitCalls.filter((call) => call.args[0] === 'push' && call.args.some((arg) => arg.includes('refs/notes/commits')))
        expect(notePushes.length).toBeGreaterThan(1)
    })

    test('adding Staging while connected rewrites the fingerprint so Staging can promote that version', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev')
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        const before = remoteNote(bare, head, path.join(tmp, 'note-before'))
        expect(before).not.toBe(environmentListFingerprint(chain))
        const saved = await sync.setEnvironment('dev', chain)
        expect(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()).toBe(head)
        expect(saved.state).toBe('up-to-date')
        expect(remoteNote(bare, head, path.join(tmp, 'note-after'))).toBe(environmentListFingerprint(chain))

        const stagingDir = path.join(tmp, 'staging-versions')
        process.env.CUTTLELY_VERSIONS_DIR = stagingDir
        resetForTests()
        const staging = makeSync({
            store: () => new VersionStore(stagingDir),
            checkEveryMs: 60_000,
            retryMs: [60_000]
        })
        await staging.setEnvironment('staging', chain)
        const read = await staging.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(read.state).toBe('up-to-date')
        expect(refOf(stagingDir, 'refs/versions/incoming')).toBe(head)
        staging.stop()
    })

    test('the next sync restores an environment list record that was removed', async () => {
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev')
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        const fingerprint = remoteNote(bare, head, path.join(tmp, 'note-kept'))
        execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', 'refs/notes/commits'], { env: cleanEnv() })
        expect(bareRef(bare, 'refs/notes/commits')).toBeNull()
        await sync.sync()
        await sync.idle()
        const status = await sync.status()
        expect(status.state).toBe('up-to-date')
        expect(remoteNote(bare, head, path.join(tmp, 'note-restored'))).toBe(fingerprint)
    })

    test('repairing an unreadable list drops versions from the old source and clears the stopped message', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        await sync.disconnect()
        await sync.setEnvironment('prod')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(head)
        const role = path.join(versionsDir(), '.git', 'versions-environment.json')
        fs.writeFileSync(role, '{')
        const broken = await sync.status()
        expect(broken.state).toBe('stopped')
        expect(broken.code).toBe('LIST_UNREADABLE')
        expect(broken.environments).toEqual([])
        expect(broken.message).toBe('The environment list could not be read. Save it again.')
        const repaired = await sync.setEnvironment('prod', chain)
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBeNull()
        expect(repaired.message).not.toContain('could not be read')
        expect(repaired.state).not.toBe('stopped')
    })

    test('repairing an unreadable list back to the same source clears the card and reads again', async () => {
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        await sync.disconnect()
        await sync.setEnvironment('prod')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(head)
        fs.writeFileSync(path.join(versionsDir(), '.git', 'versions-environment.json'), '{')
        expect((await sync.status()).message).toContain('could not be read')
        const repaired = await sync.setEnvironment('prod', [
            { name: 'dev', branch: 'main', server: 'dev' },
            { name: 'prod', branch: 'main', server: 'prod' }
        ])
        expect(repaired.message).not.toContain('could not be read')
        expect(repaired.state).toBe('up-to-date')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(head)
    })

    test('the Prod repair body restores the saved pair and does not copy to main', async () => {
        const body = {
            environment: 'prod',
            environments: [
                { name: 'dev', branch: 'main', server: 'dev' },
                { name: 'prod', branch: 'main', server: 'prod' }
            ]
        }
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await save('One')
        await sync.setEnvironment('prod')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareMain(bare)).toBeNull()
        const role = path.join(versionsDir(), '.git', 'versions-environment.json')
        fs.writeFileSync(role, '{')
        expect((await sync.status()).message).toContain('could not be read')
        const pushes = gitCalls.filter((call) => call.args[0] === 'push' && call.args.some((arg) => arg.includes('refs/heads/main'))).length
        const repaired = await sync.setEnvironment(body.environment, body.environments)
        expect(repaired.environment).toBe('prod')
        expect(repaired.role).toBe('read')
        expect(repaired.message).not.toContain('could not be read')
        expect(JSON.parse(fs.readFileSync(role, 'utf8'))).toEqual({ environment: 'prod' })
        expect(bareMain(bare)).toBeNull()
        expect(gitCalls.filter((call) => call.args[0] === 'push' && call.args.some((arg) => arg.includes('refs/heads/main'))).length).toBe(
            pushes
        )
    })

    test('a corrupt connection keeps a valid list and a saved-pair save does not replace it', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const role = path.join(versionsDir(), '.git', 'versions-environment.json')
        const savedList = fs.readFileSync(role, 'utf8')
        fs.writeFileSync(path.join(versionsDir(), '.git', 'versions-github.json'), '{')
        const status = await sync.status()
        expect(status.code).toBe('CONNECTION_UNREADABLE')
        expect(status.message).toBe('The saved GitHub connection could not be read. Disconnect and connect again.')
        expect(status.environments).toEqual(chain)
        expect(status.environment).toBe('dev')
        await expect(
            sync.setEnvironment('dev', [
                { name: 'dev', branch: 'main', server: 'dev' },
                { name: 'prod', branch: 'main', server: 'prod' }
            ])
        ).rejects.toMatchObject({
            status: 409,
            message: 'The environment list on this server is still valid, so it was not replaced.'
        })
        expect(fs.readFileSync(role, 'utf8')).toBe(savedList)
        expect((await sync.status()).environments).toEqual(chain)
    })

    test('an environment-only save does not repair an unreadable list or publish a note', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const head = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        const fingerprint = remoteNote(bare, head, path.join(tmp, 'note-named'))
        const role = path.join(versionsDir(), '.git', 'versions-environment.json')
        fs.writeFileSync(role, '{')
        const broken = fs.readFileSync(role, 'utf8')
        const calls = gitCalls.length
        await expect(sync.setEnvironment('dev')).rejects.toMatchObject({
            status: 409,
            message: 'The environment list could not be read. Save it again.'
        })
        await expect(sync.setEnvironment(null)).rejects.toMatchObject({
            status: 409,
            message: 'The environment list could not be read. Save it again.'
        })
        expect(fs.readFileSync(role, 'utf8')).toBe(broken)
        expect(gitCalls.length).toBe(calls)
        expect(remoteNote(bare, head, path.join(tmp, 'note-still-named'))).toBe(fingerprint)
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('could not be read')
    })

    test('a named list with no environment is not waiting and cannot connect', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await save('One')
        const chosen = await sync.setEnvironment(null, chain)
        expect(chosen.environment).toBeNull()
        expect(chosen.waiting).toBeNull()
        expect(chosen.state).toBe('stopped')
        expect(chosen.message).toContain("Pick this server's environment")
        expect(chosen.message).not.toContain('waiting to be copied')
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining("Pick this server's environment")
        })
        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)

        await sync.setEnvironment('dev', chain)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        fs.writeFileSync(path.join(versionsDir(), '.git', 'versions-environment.json'), JSON.stringify({ environments: chain }) + '\n')
        const stuck = await sync.status()
        expect(stuck.connected).toBe(true)
        expect(stuck.waiting).toBeNull()
        expect(stuck.state).toBe('stopped')
        expect(stuck.message).toContain("Pick this server's environment")
        expect(stuck.message).not.toContain('waiting to be copied')
    })

    test('a server that reads cannot connect until the previous environment has versions there', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const saved = path.join(versionsDir(), '.git', 'versions-github.json')
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Dev server copies to. This one has no versions from Dev yet.'
        })
        expect(fs.existsSync(saved)).toBe(false)

        await sync.setEnvironment('dev', chain)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await sync.disconnect()
        await sync.setEnvironment('prod', chain)
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Staging server copies to. This one has no versions from Staging yet.'
        })
        expect(fs.existsSync(saved)).toBe(false)

        await sync.setEnvironment('staging', chain)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(status.connected).toBe(true)
        expect(status.state).not.toBe('stopped')
    })

    test('a named middle server refuses a history-start-only source and publishes nothing', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await getStore().ensure()
        const start = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        await sync.setEnvironment('dev', chain)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(bareMain(bare)).toBe(start)
        expect(remoteNote(bare, start, path.join(tmp, 'history-start-note'))).toBe(environmentListFingerprint(chain))

        await sync.disconnect()
        await sync.setEnvironment('staging', chain)
        const calls = gitCalls.length
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Dev server copies to. This one has no versions from Dev yet.'
        })

        expect(fs.existsSync(path.join(versionsDir(), '.git', 'versions-github.json'))).toBe(false)
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
        expect(gitCalls.slice(calls).some((call) => call.args[0] === 'push')).toBe(false)
        expect(bareMain(bare)).toBe(start)
    })

    test('a middle server does not copy while its source read is waiting', async () => {
        const backfill = jest.spyOn(sync as any, 'backfillActiveLatestCopy').mockResolvedValue(undefined)
        const read = jest.spyOn(sync as any, 'readOnce').mockImplementation(async function (this: any) {
            this.state = 'waiting'
        })
        const copy = jest.spyOn(sync as any, 'pushOnce').mockResolvedValue(undefined)
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]

        await sync.sync({
            invalid: false,
            environment: 'staging',
            environments: chain,
            reads: true,
            copies: true,
            sourceBranch: 'main',
            publishBranch: 'staging',
            verifiedSource: null
        } as any)

        expect(backfill).toHaveBeenCalled()
        expect(read).toHaveBeenCalled()
        expect(copy).not.toHaveBeenCalled()
    })

    test('a README on main is not versions from the previous environment', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        foreignCommit(bare, path.join(tmp, 'readme'))
        const readme = bareMain(bare)
        const saved = path.join(versionsDir(), '.git', 'versions-github.json')
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        const calls = gitCalls.length
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Dev server copies to. This one has no versions from Dev yet.'
        })
        expect(fs.existsSync(saved)).toBe(false)
        expect(gitCalls.slice(calls).some((call) => call.args[0] === 'push')).toBe(false)
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
        expect(bareRef(bare, 'refs/notes/commits')).toBeNull()
        expect(bareMain(bare)).toBe(readme)

        const empty = makeBare(path.join(tmp, 'empty.git'))
        await sync.setEnvironment('dev', chain)
        const status = await sync.connect({ repo: `file://${empty}`, token: TOKEN }, WS)
        expect(status.connected).toBe(true)
        expect(bareMain(empty)).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
        expect(bareRef(bare, 'refs/notes/commits')).toBeNull()
    })

    test('selecting Staging while Dev is connecting does not save that list or copy there', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        let switching: Promise<unknown> | null = null
        sync = makeSync({
            checkEveryMs: 60_000,
            retryMs: [60_000],
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (args[0] === 'ls-remote' && !switching) switching = sync.setEnvironment('staging', chain)
            }
        })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(switching).toBeTruthy()
        await expect(switching).rejects.toMatchObject({
            status: 409,
            message: 'Disconnect GitHub before changing what this server reads or copies.'
        })
        expect(status.connected).toBe(true)
        expect(status.environment).toBe('dev')
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
        expect(bareMain(bare)).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
        const role = JSON.parse(fs.readFileSync(path.join(versionsDir(), '.git', 'versions-environment.json'), 'utf8'))
        expect(role.environment).toBe('dev')
    })

    test('deleting the recorded list between the listing and the fetch saves nothing', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const saved = path.join(versionsDir(), '.git', 'versions-github.json')
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('dev', chain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await sync.disconnect()
        await sync.setEnvironment('staging', chain)
        let listed = false
        const deps = (sync as unknown as { deps: { onGit?: (args: string[], env: Record<string, string>) => void } }).deps
        deps.onGit = (args, env) => {
            gitCalls.push({ args, env })
            if (args[0] === 'ls-remote') listed = true
            else if (listed && args[0] === 'fetch') {
                listed = false
                execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', 'refs/notes/commits'], { env: cleanEnv() })
            }
        }
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Dev server copies to. This one has no versions from Dev yet.'
        })
        expect(fs.existsSync(saved)).toBe(false)
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
    })

    test('a note on another commit, or a different list on the tip, is refused', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const saved = path.join(versionsDir(), '.git', 'versions-github.json')
        foreignCommit(bare, path.join(tmp, 'readme-tip'))
        const work = path.join(tmp, 'other-note')
        fs.mkdirSync(work)
        const env = noteAuthorEnv()
        execFileSync('git', ['init', '-q'], { cwd: work, env })
        execFileSync('git', ['fetch', '-q', `file://${bare}`, 'refs/heads/main:refs/heads/main'], { cwd: work, env })
        execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'other'], { cwd: work, env })
        const other = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, env, encoding: 'utf8' }).trim()
        execFileSync('git', ['notes', 'add', '-m', environmentListFingerprint(chain), other], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'HEAD:refs/heads/other', 'refs/notes/commits:refs/notes/commits'], {
            cwd: work,
            env
        })
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Dev server copies to. This one has no versions from Dev yet.'
        })
        expect(fs.existsSync(saved)).toBe(false)
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()

        execFileSync('git', ['notes', 'add', '-f', '-m', 'not-this-list', bareMain(bare) as string], { cwd: work, env })
        execFileSync('git', ['push', '-q', `file://${bare}`, 'refs/notes/commits:refs/notes/commits'], { cwd: work, env })
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 400,
            message: 'Connect the repository your Dev server copies to. This one has no versions from Dev yet.'
        })
        expect(fs.existsSync(saved)).toBe(false)
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
    })

    test('a newer tip with a matching note is installed and a middle environment copies on that pass', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const fingerprint = environmentListFingerprint(chain)
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        seedRecordedVersions('refs/heads/main', chain)
        const listed = bareMain(bare)
        let fetches = 0
        let newer = ''
        sync.stop()
        sync = makeSync({
            checkEveryMs: 60_000,
            retryMs: [60_000],
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (args[0] !== 'fetch') return
                fetches += 1
                if (fetches === 2) newer = advancePrevious('refs/heads/main', fingerprint)
            }
        })
        setGithubForTests(sync)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(newer).not.toBe('')
        expect(newer).not.toBe(listed)
        expect(status.state).not.toBe('stopped')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(newer)
        expect(bareRef(bare, 'refs/heads/staging')).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
    })

    test('a newer tip with a mismatched note is not installed and is not copied', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        seedRecordedVersions('refs/heads/main', chain)
        const listed = bareMain(bare)
        let fetches = 0
        let newer = ''
        sync.stop()
        sync = makeSync({
            checkEveryMs: 60_000,
            retryMs: [60_000],
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (args[0] !== 'fetch') return
                fetches += 1
                if (fetches === 2) newer = advancePrevious('refs/heads/main', 'not-this-list')
            }
        })
        setGithubForTests(sync)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(newer).not.toBe(listed)
        expect(status.state).toBe('stopped')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBeNull()
        expect(bareRef(bare, 'refs/heads/staging')).toBeNull()
    })

    test('a newer tip without a note uses the note on the latest copied version', async () => {
        const chain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        sync = makeSync({ checkEveryMs: 60_000, retryMs: [60_000] })
        setGithubForTests(sync)
        await sync.setEnvironment('staging', chain)
        await save('One')
        seedRecordedVersions('refs/heads/main', chain)
        const listed = bareMain(bare)
        let fetches = 0
        let newer = ''
        sync.stop()
        sync = makeSync({
            checkEveryMs: 60_000,
            retryMs: [60_000],
            onGit: (args, env) => {
                gitCalls.push({ args, env })
                if (args[0] !== 'fetch') return
                fetches += 1
                if (fetches === 2) newer = advancePrevious('refs/heads/main', null)
            }
        })
        setGithubForTests(sync)
        const status = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(newer).not.toBe('')
        expect(newer).not.toBe(listed)
        expect(status.state).not.toBe('stopped')
        expect(refOf(versionsDir(), 'refs/versions/incoming')).toBe(newer)
        expect(bareRef(bare, 'refs/heads/staging')).toBe(plainGit(versionsDir(), 'rev-parse', 'HEAD').trim())
    })
})

describe('local stand-in for GitHub (end-to-end runs without an account)', () => {
    test('owner/name maps to a bare repository under CUTTLELY_GITHUB_TEST_ROOT and copying works', async () => {
        const root = path.join(tmp, 'gh')
        process.env.CUTTLELY_GITHUB_TEST_ROOT = root
        const standIn = makeBare(path.join(root, 'acme', 'flows.git'))
        expect(parseRepo('acme/flows')).toEqual({ repo: 'acme/flows', url: `file://${path.join(root, 'acme', 'flows.git')}` })
        await save('One')
        const status = await sync.connect({ repo: 'acme/flows', token: TOKEN }, WS)
        expect(bareMain(standIn)).toBe(plainGit(versionsDir(), 'rev-parse', 'refs/heads/main').trim())
        expect(status).toMatchObject({ repo: 'acme/flows', url: 'https://github.com/acme/flows', state: 'up-to-date' })
        expectTokenNowhere()
    })

    test('turning the stand-in off later stops copying instead of sending it to github.com', async () => {
        const root = path.join(tmp, 'gh')
        process.env.CUTTLELY_GITHUB_TEST_ROOT = root
        makeBare(path.join(root, 'acme', 'flows.git'))
        await save('One')
        await sync.connect({ repo: 'acme/flows', token: TOKEN }, WS)
        delete process.env.CUTTLELY_GITHUB_TEST_ROOT
        const before = gitCalls.length
        await save('Two')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('Disconnect and connect again')
        expect(gitCalls.slice(before).some((call) => call.args.join(' ').includes('github.com'))).toBe(false)
    })

    test('ignored unless file remotes are allowed, and only for an absolute folder', () => {
        process.env.CUTTLELY_GITHUB_TEST_ROOT = path.join(tmp, 'gh')
        delete process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES
        expect(parseRepo('acme/flows').url).toBe('https://github.com/acme/flows.git')
        process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES = 'on'
        process.env.CUTTLELY_GITHUB_TEST_ROOT = 'relative/gh'
        expect(parseRepo('acme/flows').url).toBe('https://github.com/acme/flows.git')
    })

    test('CUTTLELY_GITHUB_TEST_API replaces api.github.com only with the stand-in on', async () => {
        const urls: string[] = []
        const fetchStub = (async (url: string) => {
            urls.push(String(url))
            return { status: 401, json: async () => ({ message: 'Bad credentials' }) } as any
        }) as unknown as typeof fetch
        sync.stop()
        sync = makeSync({ fetch: fetchStub })
        process.env.CUTTLELY_GITHUB_TEST_API = 'http://127.0.0.1:9/'
        await expect(sync.listRepos({ token: TOKEN }, WS)).rejects.toMatchObject({ status: 400 })
        expect(urls[0]).toBe('https://api.github.com/user')
        process.env.CUTTLELY_GITHUB_TEST_ROOT = path.join(tmp, 'gh')
        await expect(sync.listRepos({ token: TOKEN }, WS)).rejects.toMatchObject({ status: 400 })
        expect(urls[1]).toBe('http://127.0.0.1:9/user')
    })
})

const PUBLIC: { address: string; family: 4 }[] = [{ address: '203.0.113.10', family: 4 }]

describe('custom GitHub host', () => {
    function apiFetch(routes: Record<string, { status: number; body?: unknown }>) {
        const calls: { url: string; init: any }[] = []
        const fetchStub = (async (url: string, init: any) => {
            calls.push({ url: String(url), init })
            const hit = routes[`${init?.method || 'GET'} ${url}`] || { status: 404, body: {} }
            return { status: hit.status, json: async () => hit.body ?? null } as any
        }) as unknown as typeof fetch
        return { fetchStub, calls }
    }

    test('github.com stays the default and does not resolve a custom host', async () => {
        const { fetchStub, calls } = apiFetch({
            'GET https://api.github.com/user': { status: 401 }
        })
        sync.stop()
        sync = makeSync({
            fetch: fetchStub,
            lookup: async () => {
                throw new Error('dns should not run for github.com')
            }
        })
        await expect(sync.listRepos({ token: TOKEN }, WS)).rejects.toMatchObject({ status: 400 })
        expect(calls.map((call) => call.url)).toEqual(['https://api.github.com/user'])
        expect(calls[0].init.redirect).toBe('manual')
    })

    test.each([
        ['github.example.com', 'https://github.example.com/api/v3/user', 'https://github.example.com/acme/flows.git'],
        ['ibm.github.com', 'https://ibm.github.com/api/v3/user', 'https://ibm.github.com/acme/flows.git'],
        ['octo.ghe.com', 'https://api.octo.ghe.com/user', 'https://octo.ghe.com/acme/flows.git']
    ])('%s routes the API and the git remote to that host', (host, api, gitUrl) => {
        const endpoint = githubEndpoint(host)
        expect(parseRepo('acme/flows', endpoint).url).toBe(gitUrl)
        expect(parseRepo(`${endpoint.gitOrigin}/acme/flows.git`, endpoint).url).toBe(gitUrl)
        expect(`${endpoint.apiBase}/user`).toBe(api)
        expect(() => parseRepo('https://github.com/acme/flows', endpoint)).toThrow()
    })

    test('lists repositories on the enterprise API and does not call api.github.com', async () => {
        const { fetchStub, calls } = apiFetch({
            'GET https://github.example.com/api/v3/user': { status: 200, body: { login: 'acme-bot' } },
            'GET https://github.example.com/api/v3/user/repos?per_page=100&page=1&sort=pushed&affiliation=owner,collaborator,organization_member':
                {
                    status: 200,
                    body: [{ full_name: 'acme/flows', private: true, size: 0, permissions: { push: true } }]
                }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub, lookup: async () => PUBLIC })
        const list = await sync.listRepos({ token: TOKEN, host: 'https://github.example.com/' }, WS)
        expect(list.account).toBe('acme-bot')
        expect(list.repos.map((item) => item.repo)).toEqual(['acme/flows'])
        const requested = calls.map((call) => new URL(call.url))
        expect(requested.every((url) => url.origin === 'https://github.example.com')).toBe(true)
        expect(requested.map((url) => url.pathname)).toEqual(['/api/v3/user', '/api/v3/user/repos'])
        expect(requested.some((url) => url.hostname === 'api.github.com')).toBe(false)
        expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`)
        expect(calls[0].init.redirect).toBe('manual')
        for (const call of calls) expect(call.url).not.toContain(TOKEN)
    })

    test('a redirect is refused and the token is not sent again', async () => {
        const { fetchStub, calls } = apiFetch({
            'GET https://github.example.com/api/v3/user': { status: 302, body: { location: 'https://github.com/user' } }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub, lookup: async () => PUBLIC })
        await expect(sync.listRepos({ token: TOKEN, host: 'github.example.com' }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('redirect')
        })
        expect(calls).toHaveLength(1)
        expect(calls[0].url).toBe('https://github.example.com/api/v3/user')
    })

    test('a saved github.com token is not sent to another host', async () => {
        credentialRows.set('cred-9', { id: 'cred-9', name: 'GitHub', token: TOKEN, workspaceId: WS, host: 'github.com' })
        const fetchStub = jest.fn()
        sync.stop()
        sync = makeSync({ fetch: fetchStub as unknown as typeof fetch, lookup: async () => PUBLIC })
        await expect(sync.listRepos({ credentialId: 'cred-9', host: 'github.example.com' }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('was not sent')
        })
        expect(fetchStub).not.toHaveBeenCalled()
    })

    test('a credential saved before custom hosts is github.com and is not sent to another host', async () => {
        credentialRows.set('cred-9', { id: 'cred-9', name: 'GitHub', token: TOKEN, workspaceId: WS })
        const fetchStub = jest.fn()
        sync.stop()
        sync = makeSync({ fetch: fetchStub as unknown as typeof fetch, lookup: async () => PUBLIC })
        await expect(sync.listRepos({ credentialId: 'cred-9', host: 'octo.ghe.com' }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('github.com')
        })
        expect(fetchStub).not.toHaveBeenCalled()
    })

    test('an enterprise token is not sent to github.com', async () => {
        credentialRows.set('cred-9', { id: 'cred-9', name: 'GitHub', token: TOKEN, workspaceId: WS, host: 'github.example.com' })
        const fetchStub = jest.fn()
        sync.stop()
        sync = makeSync({ fetch: fetchStub as unknown as typeof fetch })
        await expect(sync.listRepos({ credentialId: 'cred-9' }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('was not sent')
        })
        expect(fetchStub).not.toHaveBeenCalled()
    })

    test('a private address is refused before any request', async () => {
        const fetchStub = jest.fn()
        sync.stop()
        sync = makeSync({
            fetch: fetchStub as unknown as typeof fetch,
            lookup: async () => [{ address: '10.1.2.3', family: 4 }]
        })
        await expect(sync.listRepos({ token: TOKEN, host: 'github.example.com' }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('outbound policy')
        })
        expect(fetchStub).not.toHaveBeenCalled()
    })

    test('loopback and link-local stay blocked when the HTTP security check is off', async () => {
        process.env.HTTP_SECURITY_CHECK = 'false'
        try {
            for (const address of ['127.0.0.1', '169.254.169.254']) {
                const fetchStub = jest.fn()
                sync.stop()
                sync = makeSync({
                    fetch: fetchStub as unknown as typeof fetch,
                    lookup: async () => [{ address, family: 4 }]
                })
                await expect(sync.listRepos({ token: TOKEN, host: 'github.example.com' }, WS)).rejects.toMatchObject({
                    message: expect.stringContaining('outbound policy')
                })
                expect(fetchStub).not.toHaveBeenCalled()
            }
        } finally {
            delete process.env.HTTP_SECURITY_CHECK
        }
    })

    test('a private address is contacted only when the HTTP security check is turned off', async () => {
        process.env.HTTP_SECURITY_CHECK = 'false'
        try {
            const { fetchStub, calls } = apiFetch({
                'GET https://github.example.com/api/v3/user': { status: 401 }
            })
            sync.stop()
            sync = makeSync({
                fetch: fetchStub,
                lookup: async () => [{ address: '10.1.2.3', family: 4 }]
            })
            await expect(sync.listRepos({ token: TOKEN, host: 'github.example.com' }, WS)).rejects.toMatchObject({ status: 400 })
            expect(calls[0].url).toBe('https://github.example.com/api/v3/user')
        } finally {
            delete process.env.HTTP_SECURITY_CHECK
        }
    })

    test('the test stand-in does not capture a custom host', async () => {
        process.env.CUTTLELY_GITHUB_TEST_API = 'http://127.0.0.1:9'
        process.env.CUTTLELY_GITHUB_TEST_ROOT = path.join(tmp, 'gh')
        const { fetchStub, calls } = apiFetch({
            'GET https://github.example.com/api/v3/user': { status: 401 }
        })
        sync.stop()
        sync = makeSync({ fetch: fetchStub, lookup: async () => PUBLIC })
        await expect(sync.listRepos({ token: TOKEN, host: 'github.example.com' }, WS)).rejects.toMatchObject({ status: 400 })
        expect(calls[0].url).toBe('https://github.example.com/api/v3/user')
        delete process.env.CUTTLELY_GITHUB_TEST_API
        delete process.env.CUTTLELY_GITHUB_TEST_ROOT
    })

    test('git refuses a private address before the token is used', async () => {
        const command = jest.fn()
        sync.stop()
        sync = makeSync({
            lookup: async () => [{ address: '10.1.2.3', family: 4 }],
            command
        })
        await expect(sync.connect({ repo: 'acme/flows', token: TOKEN, host: 'github.example.com' }, WS)).rejects.toMatchObject({
            message: expect.stringContaining('outbound policy')
        })
        expect(command).not.toHaveBeenCalled()
        expect(credentialRows.size).toBe(0)
    })

    test('connect stores the host and aims git at it, with the token only in the scoped header', async () => {
        const calls: { args: string[]; env: Record<string, string> }[] = []
        sync.stop()
        sync = makeSync({
            lookup: async () => PUBLIC,
            command: async (args, env) => {
                calls.push({ args, env })
                if (args[0] === 'ls-remote') return { ok: true, stdout: '', stderr: '', timedOut: false }
                return { ok: false, stdout: '', stderr: 'could not resolve host', timedOut: false }
            }
        })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: 'acme/flows', token: TOKEN, host: 'GitHub.Example.com' }, WS)
        const file = path.join(versionsDir(), '.git', 'versions-github.json')
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
        expect(saved.host).toBe('github.example.com')
        expect(saved.remote).toBe('https://github.example.com/acme/flows.git')
        expect(JSON.stringify(saved)).not.toContain(TOKEN)
        expect(credentialRows.get('cred-1')?.host).toBe('github.example.com')
        expect(calls.length).toBeGreaterThan(0)
        for (const call of calls) {
            const urls = call.args.filter((arg) => arg.includes('://'))
            expect(urls.every((url) => url.startsWith('https://github.example.com/'))).toBe(true)
            expect(call.args.join(' ')).not.toContain('github.com/')
            expect(call.args.join(' ')).not.toContain(TOKEN)
            expect(call.env.GIT_CONFIG_KEY_0).toBe('http.https://github.example.com/acme/flows.git.extraHeader')
            expect(call.env.GIT_CONFIG_VALUE_1).toBe('false')
            expect(call.env.GIT_CONFIG_VALUE_2).toBe('true')
        }
        const before = calls.length
        saved.host = 'other.example.com'
        fs.writeFileSync(file, JSON.stringify(saved))
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('Disconnect and connect again')
        expect(calls.length).toBe(before)
    })
})

describe('durable GitHub tip records', () => {
    test.each([
        ['direct', 'the same tip', false, false],
        ['direct', 'a later GitHub tip', false, true],
        ['grafted', 'the same tip', true, false],
        ['grafted', 'a later GitHub tip', true, true]
    ])('a %s copy keeps ownership when the same store reads %s', async (_copy, _tip, grafted, changed) => {
        if (grafted) foreignCommit(bare, path.join(tmp, 'role-switch-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const folder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`
        const before = ownedPathRecords()[0].paths
        expect(before.some((file) => file.startsWith(`${folder}/`))).toBe(true)
        await sync.disconnect()

        if (changed) {
            commitGithubChange(
                bare,
                path.join(tmp, `role-switch-change-${grafted ? 'graft' : 'direct'}`),
                (work) => fs.writeFileSync(path.join(work, 'github-note.txt'), 'keep this file\n'),
                'Add a GitHub file'
            )
        }
        await sync.setEnvironment('prod')
        const read = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(read).toMatchObject({ role: 'read', state: 'up-to-date' })
        expect(ownedPathRecords()[0].paths).toEqual(before)

        await sync.disconnect()
        await sync.setEnvironment('dev')
        const copying = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(copying).toMatchObject({ role: 'copy', state: 'up-to-date' })
        await save('Two')
        await settle()

        const tip = bareMain(bare)!
        expect((await sync.status()).state).toBe('up-to-date')
        expect(bareGrep(bare, tip, 'Two')).toContain(`${folder}/`)
        if (changed) expect(bareFile(bare, tip, 'github-note.txt')).toBe('keep this file\n')
    })

    test('a reader keeps ownership when another Dev history store advances the tip', async () => {
        await save('One')
        await flushVersions()
        const firstDir = versionsDir()
        const otherDir = path.join(tmp, 'other-dev-versions')
        fs.cpSync(firstDir, otherDir, { recursive: true })
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const before = ownedPathRecords(firstDir)[0].paths
        await sync.disconnect()
        sync.stop()

        process.env.CUTTLELY_VERSIONS_DIR = otherDir
        resetForTests()
        sync = makeSync()
        setGithubForTests(sync)
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await save('Two')
        await settle()
        const otherTip = bareMain(bare)!
        await sync.disconnect()
        sync.stop()

        process.env.CUTTLELY_VERSIONS_DIR = firstDir
        resetForTests()
        sync = makeSync()
        setGithubForTests(sync)
        await sync.setEnvironment('prod')
        const read = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(read).toMatchObject({ role: 'read', state: 'up-to-date' })
        expect(refOf(firstDir, 'refs/versions/incoming')).toBe(otherTip)
        expect(ownedPathRecords(firstDir)[0].paths).toEqual(before)

        await sync.disconnect()
        await sync.setEnvironment('dev')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(ownedPathRecords(firstDir)[0].paths).toEqual(before)
        await save('Three')
        await settle()
        const updated = await sync.status()
        expect(updated).toMatchObject({ state: 'up-to-date', message: expect.stringContaining('Up to date') })
        expect(bareGrep(bare, bareMain(bare)!, 'Three')).toContain('flows/')
    })

    test.each([
        ['the same tip', false],
        ['a later GitHub tip', true]
    ])('a Prod-first store stops as a second copier and can return to reading %s', async (_tip, changed) => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await sync.disconnect()
        sync.stop()

        const readerDir = path.join(tmp, `prod-first-${changed ? 'changed' : 'same'}`)
        process.env.CUTTLELY_VERSIONS_DIR = readerDir
        resetForTests()
        sync = makeSync()
        setGithubForTests(sync)
        await sync.setEnvironment('prod')
        expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({
            role: 'read',
            state: 'up-to-date'
        })
        await sync.disconnect()

        if (changed) {
            commitGithubChange(
                bare,
                path.join(tmp, 'prod-first-change'),
                (work) => fs.writeFileSync(path.join(work, 'github-note.txt'), 'keep this file\n'),
                'Add a GitHub file'
            )
        }

        await sync.setEnvironment('dev')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await save('Two')
        await settle()
        expect((await sync.status()).state).toBe('stopped')
        const stoppedTip = bareMain(bare)!

        await sync.disconnect()
        await sync.setEnvironment('prod')
        expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({
            role: 'read',
            state: 'up-to-date'
        })
        expect(bareMain(bare)).toBe(stoppedTip)
        if (changed) expect(bareFile(bare, stoppedTip, 'github-note.txt')).toBe('keep this file\n')
    })

    test('a background reader refuses a foreign commit with only a forged Flow trailer', async () => {
        const readerDir = path.join(tmp, 'reader-forged-source')
        const reader = makeSync({ store: () => new VersionStore(readerDir), checkEveryMs: 60_000, retryMs: [60_000] })
        await reader.setEnvironment('prod')
        const waiting = await reader.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(waiting.state).toBe('waiting')
        expect(latestCopyTips(readerDir)).toEqual([])
        expect(refOf(readerDir, 'refs/versions/incoming')).toBeNull()

        foreignCommit(bare, path.join(tmp, 'forged-background'), 'main', {}, `Unrelated commit\n\nVersion-Flow: ${ID}`)
        const foreign = bareMain(bare)
        await reader.sync()
        await reader.idle()

        const stopped = await reader.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain('no versions from a Dev server')
        expect(bareMain(bare)).toBe(foreign)
        expect(latestCopyTips(readerDir)).toEqual([])
        expect(refOf(readerDir, 'refs/versions/incoming')).toBeNull()
        reader.stop()
    })

    test('an empty Prod reader waits through non-version tips and accepts the first real version', async () => {
        const readerDir = path.join(tmp, 'reader-empty-source')
        const reader = makeSync({ store: () => new VersionStore(readerDir), checkEveryMs: 60_000, retryMs: [60_000] })
        await reader.setEnvironment('prod')
        const waiting = await reader.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(waiting.state).toBe('waiting')
        expect(waiting.message).toContain('Looking for new versions from Dev')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBeNull()
        expect(latestCopyTips(readerDir)).toEqual([])

        foreignCommit(bare, path.join(tmp, 'reader-readme-only'))
        const readme = bareMain(bare)
        await reader.sync()
        await reader.idle()
        expect((await reader.status()).state).toBe('waiting')
        expect((await reader.status()).message).toContain('Looking for new versions from Dev')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBeNull()
        expect(latestCopyTips(readerDir)).toEqual([])
        expect(bareMain(bare)).toBe(readme)

        execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', 'refs/heads/main'], { env: cleanEnv() })
        await getStore().ensure()
        const start = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
        seedRemote('refs/heads/main')
        await reader.sync()
        await reader.idle()
        expect((await reader.status()).state).toBe('waiting')
        expect((await reader.status()).message).toContain('Looking for new versions from Dev')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBeNull()
        expect(latestCopyTips(readerDir)).toEqual([])
        expect(bareMain(bare)).toBe(start)

        setGithubForTests(sync)
        await save('One')
        const dev = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(dev.state).toBe('up-to-date')
        const version = bareMain(bare)!
        expect(version).not.toBe(start)

        await reader.sync()
        await reader.idle()
        expect((await reader.status()).state).toBe('up-to-date')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(version)
        expect(latestCopyTips(readerDir)).toEqual([version])
        reader.stop()
    })

    test('a standalone reader remembers its accepted tip and rejects a later reset', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const accepted = bareMain(bare)!
        expect(accepted).not.toBe(first)

        const readerDir = path.join(tmp, 'reader-versions')
        const readerStore = new VersionStore(readerDir)
        const reader = makeSync({ store: () => readerStore, checkEveryMs: 60_000, retryMs: [60_000] })
        expect(readerStore.dir).not.toBe(getStore().dir)
        await reader.setEnvironment('prod')
        const connected = await reader.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(connected.state).toBe('up-to-date')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(accepted)

        const calls = gitCalls.length
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await reader.sync()
        await reader.idle()
        const stopped = await reader.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain('not the history this server has')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(accepted)
        expect(gitCalls.slice(calls).some((call) => call.args[0] === 'push')).toBe(false)
        expect(bareMain(bare)).toBe(first)
        reader.stop()
    })

    test('a standalone reader keeps its accepted tip when the source branch disappears', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const accepted = bareMain(bare)!
        const readerDir = path.join(tmp, 'reader-missing-source')
        const reader = makeSync({ store: () => new VersionStore(readerDir), checkEveryMs: 60_000, retryMs: [60_000] })
        await reader.setEnvironment('prod')
        await reader.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(accepted)

        execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', 'refs/heads/main'], { env: cleanEnv() })
        await reader.sync()
        await reader.idle()
        const stopped = await reader.status()
        expect(stopped.state).toBe('stopped')
        expect(stopped.message).toContain('not the history this server has')
        expect(refOf(readerDir, 'refs/versions/incoming')).toBe(accepted)
        reader.stop()
    })

    test('startup migrates an old direct-copy ref before checking a connected reset', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const latest = bareMain(bare)!
        deleteLatestCopyRefs()
        expect(latestCopyTips()).toEqual([])

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        sync.stop()
        sync = makeSync()
        setGithubForTests(sync)
        sync.start()
        await new Promise((resolve) => setTimeout(resolve, 20))
        await sync.idle()

        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('not the history this server has')
        expect(bareMain(bare)).toBe(first)
        expect(latestCopyTips()).toEqual([latest])
    })

    test('Connect migrates an old direct-copy ref before listing the remote', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const latest = bareMain(bare)!
        deleteLatestCopyRefs()
        fs.rmSync(path.join(versionsDir(), '.git', 'versions-github.json'))
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })

        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
        expect(latestCopyTips()).toEqual([latest])
        expect(bareMain(bare)).toBe(first)
    })

    test('Disconnect migrates an old graft ref before active refs are removed', async () => {
        foreignCommit(bare, path.join(tmp, 'upgrade-graft-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const latest = bareMain(bare)!
        deleteLatestCopyRefs()
        expect(latestCopyTips()).toEqual([])

        await sync.disconnect()
        expect(latestCopyTips()).toEqual([latest])
        expect(refOf(versionsDir(), 'refs/versions/github')).toBeNull()
        expect(refOf(versionsDir(), 'refs/versions/github-remote')).toBeNull()
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
        expect(bareMain(bare)).toBe(first)
    })

    test('direct reconnect after local rewind never regresses the durable tip', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const latest = bareMain(bare)!
        await sync.disconnect()

        plainGit(versionsDir(), 'reset', '--hard', first)
        const reconnected = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(reconnected.state).toBe('up-to-date')
        expect(latestCopyTips()).toEqual([latest])
        await sync.disconnect()
        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
    })

    test.each(['direct', 'graft'] as const)(
        'disconnect after remote accepts a %s push still records the landed durable tip',
        async (kind) => {
            if (kind === 'graft') foreignCommit(bare, path.join(tmp, 'disconnect-after-push-base'))
            await save('One')
            await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
            const first = bareMain(bare)!

            sync.stop()
            let disconnected = false
            const racing = makeSync({
                afterGit: async (args, result) => {
                    if (!disconnected && result.ok && args[0] === 'push' && args.some((arg) => arg.endsWith(':refs/heads/main'))) {
                        disconnected = true
                        await racing.disconnect()
                    }
                }
            })
            sync = racing
            setGithubForTests(sync)
            await save('Two')
            await settle()
            const landed = bareMain(bare)!
            expect(disconnected).toBe(true)
            expect(landed).not.toBe(first)
            expect((await sync.status()).connected).toBe(false)
            expect(latestCopyTips()).toEqual([landed])
            expect(refOf(versionsDir(), 'refs/versions/github')).toBeNull()
            expect(refOf(versionsDir(), 'refs/versions/github-remote')).toBeNull()

            execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
            await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
                status: 409,
                message: expect.stringContaining('not the history this server has')
            })
        }
    )

    test('repository case aliases share one latest-copy record', async () => {
        sync.stop()
        sync = makeSync({ command: localNetworkCommand(bare) })
        setGithubForTests(sync)
        await save('One')
        await sync.connect({ repo: 'Acme/Repo', token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        expect(bareMain(bare)).not.toBe(first)
        await sync.disconnect()

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await expect(sync.connect({ repo: 'acme/repo', token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
        expect(latestCopyTips()).toHaveLength(1)
        expect(bareMain(bare)).toBe(first)
    })

    test('same-name repository recreation stays blocked until the scope changes', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        await sync.disconnect()
        fs.rmSync(bare, { recursive: true, force: true })
        makeBare(bare)

        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
        expect(bareMain(bare)).toBeNull()
    })

    test('latest-copy refs are isolated by branch and restored when switching back', async () => {
        const onMain = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        const onPreview = [
            { name: 'Dev', branch: 'preview', server: 'dev' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        await sync.setEnvironment('dev', onMain)
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        await sync.disconnect()

        await sync.setEnvironment('dev', onPreview)
        const preview = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(preview.state).toBe('up-to-date')
        expect(bareRef(bare, 'refs/heads/preview')).toBeTruthy()
        await sync.disconnect()
        expect(latestCopyTips()).toHaveLength(2)

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await sync.setEnvironment('dev', onMain)
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('not the history this server has')
        })
    })

    test('graft push reported failed after landing is recognized on retry', async () => {
        foreignCommit(bare, path.join(tmp, 'ambiguous-graft-base'))
        const run = localNetworkCommand()
        let reportedFailure = false
        sync.stop()
        sync = makeSync({
            command: async (args, env) => {
                const result = await run(args, env)
                if (!reportedFailure && result.ok && args[0] === 'push' && args.some((arg) => arg.endsWith(':refs/heads/main'))) {
                    reportedFailure = true
                    return { ok: false, stdout: '', stderr: 'fatal: Could not resolve host: github.com', timedOut: false }
                }
                return result
            }
        })
        setGithubForTests(sync)
        await save('One')
        const first = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(first.state).toBe('retrying')
        const landed = bareMain(bare)!
        expect(reportedFailure).toBe(true)
        const branchPushes = () =>
            gitCalls.filter((call) => call.args[0] === 'push' && call.args.some((arg) => arg.endsWith(':refs/heads/main'))).length
        expect(branchPushes()).toBe(1)

        const recovered = await sync.tryNow()
        expect(recovered.state).toBe('up-to-date')
        expect(bareMain(bare)).toBe(landed)
        expect(branchPushes()).toBe(1)
        expect(refOf(versionsDir(), 'refs/versions/github-remote')).toBe(landed)
    })

    test.each([
        { copy: 'direct', grafted: false, retry: 'immediate', reconnect: false },
        { copy: 'direct', grafted: false, retry: 'Disconnect and Connect', reconnect: true },
        { copy: 'grafted', grafted: true, retry: 'immediate', reconnect: false },
        { copy: 'grafted', grafted: true, retry: 'Disconnect and Connect', reconnect: true }
    ])('a multi-version $copy copy reported failed keeps every owned path on $retry retry', async ({ grafted, reconnect }) => {
        if (grafted) foreignCommit(bare, path.join(tmp, `multi-failure-base-${reconnect ? 'reconnect' : 'immediate'}`))
        const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
        const firstFolder = `flows/${flowFolderName({ id: ID, name: 'Bakery helper' })}`
        const secondFolder = `flows/${flowFolderName({ id: other, name: 'Catering quotes' })}`
        await save('First version')
        await recordFlowVersion(
            { id: other, name: 'Catering quotes', type: 'CHATFLOW', flowData: JSON.stringify(flow('Second version')) },
            { lookupCredentials }
        )
        await flushVersions()

        const run = localNetworkCommand()
        let reportedFailure = false
        sync.stop()
        sync = makeSync({
            command: async (args, env) => {
                const result = await run(args, env)
                if (!reportedFailure && result.ok && args[0] === 'push' && args.some((arg) => arg.endsWith(':refs/heads/main'))) {
                    reportedFailure = true
                    return { ok: false, stdout: '', stderr: 'fatal: Could not resolve host: github.com', timedOut: false }
                }
                return result
            }
        })
        setGithubForTests(sync)
        expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({ state: 'retrying' })
        const landed = bareMain(bare)!
        expect(reportedFailure).toBe(true)

        if (reconnect) {
            await sync.disconnect()
            expect(await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).toMatchObject({ state: 'up-to-date' })
        } else {
            expect(await sync.tryNow()).toMatchObject({ state: 'up-to-date' })
        }
        const owned = ownedPathRecords()[0]
        expect(owned.latest).toBe(landed)
        expect(owned.paths.some((file) => file.startsWith(`${firstFolder}/`))).toBe(true)
        expect(owned.paths.some((file) => file.startsWith(`${secondFolder}/`))).toBe(true)

        await save('First version changed later')
        await settle()
        expect(await sync.status()).toMatchObject({ state: 'up-to-date' })
        expect(bareGrep(bare, bareMain(bare)!, 'First version changed later')).toContain(`${firstFolder}/`)
    })

    test('local main rewind cannot replace files from a newer remote copy', async () => {
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        const remote = bareMain(bare)!
        plainGit(versionsDir(), 'reset', '--hard', first)

        await save('Three')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('never overwrites GitHub')
        expect(bareMain(bare)).toBe(remote)
        expect(bareGrep(bare, remote, 'Two')).toContain('flows/')
        expectFastForwardOnly()
    })

    test('missing active graft ref cannot bypass durable descent check', async () => {
        foreignCommit(bare, path.join(tmp, 'missing-graft-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const first = bareMain(bare)!
        await save('Two')
        await settle()
        expect(bareMain(bare)).not.toBe(first)
        plainGit(versionsDir(), 'update-ref', '-d', 'refs/versions/github-remote')

        execFileSync('git', ['--git-dir', bare, 'update-ref', 'refs/heads/main', first], { env: cleanEnv() })
        await save('Three')
        await settle()
        const status = await sync.status()
        expect(status.state).toBe('stopped')
        expect(status.message).toContain('not the history this server has')
        expect(bareMain(bare)).toBe(first)
    })

    test('a grafted scope remains grafted after reconnect', async () => {
        foreignCommit(bare, path.join(tmp, 'grafted-reconnect-base'))
        await save('One')
        await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        const firstGraft = bareMain(bare)!
        const localFirst = refOf(versionsDir(), 'refs/heads/main')
        expect(firstGraft).not.toBe(localFirst)
        await sync.disconnect()
        const connected = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(connected.state).toBe('up-to-date')

        await save('Two')
        await settle()
        const nextGraft = bareMain(bare)!
        const localNext = refOf(versionsDir(), 'refs/heads/main')
        expect(nextGraft).not.toBe(localNext)
        expect(bareRef(bare, `${nextGraft}^`)).toBe(firstGraft)
        expect(refOf(versionsDir(), 'refs/versions/github-remote')).toBe(nextGraft)
    })
})

// R14: node identifiers may begin with a hyphen.
test('version proof accepts a leading hyphen and rejects a leading dot', async () => {
    const data = flow('One')
    data.nodes[0].id = '-analyst'
    await recordFlowVersion({ id: ID, name: 'Bakery helper', type: 'CHATFLOW', flowData: JSON.stringify(data) }, { lookupCredentials })
    const folder = flowFolderName({ id: ID, name: 'Bakery helper' })
    expect(Object.keys(versionFiles(versionsDir()))).toContain(`flows/${folder}/nodes/-analyst.json`)
    const internal = sync as any
    expect(await internal.versionFileProof('HEAD', folder, 'nodes/-analyst.json', new Map())).toBe(true)
    expect(await internal.versionFileProof('HEAD', folder, 'nodes/.analyst.json', new Map())).toBe(false)
})

const REVIEW_STALE = 'This review is no longer current. Try again to check GitHub.'
const REVIEW_RELOAD =
    'This review replaces or removes version files on GitHub. Reload this page to review those changes, then approve. Nothing was changed on GitHub.'
const proofFolder = () => flowFolderName({ id: ID, name: 'Bakery helper' })
const nodeFile = () => `flows/${proofFolder()}/nodes/harnessChief_0.json`

async function queueVersion(text: string, data = flow(text)) {
    setGithubForTests(null)
    await recordFlowVersion({ id: ID, name: 'Bakery helper', type: 'CHATFLOW', flowData: JSON.stringify(data) }, { lookupCredentials })
    await flushVersions()
    setGithubForTests(sync)
}

async function changedReview(text = 'GitHub edit') {
    await save('One')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    sync.stop()
    const file = nodeFile()
    const changed = commitGithubChange(
        bare,
        path.join(tmp, 'review-edit'),
        (work) => {
            const full = path.join(work, file)
            const node = JSON.parse(fs.readFileSync(full, 'utf8'))
            node.data.inputs.instructions = text
            fs.writeFileSync(full, JSON.stringify(node))
        },
        'Edit version on GitHub'
    )
    await queueVersion('Two')
    return { file, changed }
}

function scopeRefs() {
    return plainGit(
        versionsDir(),
        'for-each-ref',
        '--format=%(refname) %(objectname)',
        'refs/versions/github-owned',
        'refs/versions/github-latest'
    )
}

describe('whole-range GitHub version-file review', () => {
    test.each([undefined, false])('unacknowledged replacement (%s) consumes nothing and the same id can be approved', async (ack) => {
        const { file, changed } = await changedReview()
        const stopped = await sync.tryNow()
        const review = stopped.recovery!
        expect(review.restore).toEqual([])
        expect(review.keepDeleted).toEqual([])
        expect(review.replace).toEqual([expect.objectContaining({ file, reason: 'changed-on-github' })])
        const refs = scopeRefs()
        const snapshot = bareLog(bare)
        const calls = gitCalls.length
        const run = jest.spyOn(sync as any, 'syncBody')
        await expect(sync.tryNow('0'.repeat(64))).rejects.toMatchObject({ status: 409, message: REVIEW_STALE })
        await expect(sync.tryNow(review.reviewId, ack)).rejects.toMatchObject({ status: 409, message: REVIEW_RELOAD })
        expect(run).not.toHaveBeenCalled()
        expect(gitCalls).toHaveLength(calls)
        expect(scopeRefs()).toBe(refs)
        expect(bareLog(bare)).toBe(snapshot)
        expect(bareMain(bare)).toBe(changed)
        expect(await sync.status()).toMatchObject({ state: 'stopped', message: stopped.message, recovery: { reviewId: review.reviewId } })
        expect((await sync.tryNow(review.reviewId, true)).state).toBe('up-to-date')
        expect(bareFile(bare, bareMain(bare)!, file)).toContain('Two')
        expect(bareFile(bare, changed, file)).toContain('GitHub edit')
        expect(ownedPathRecords()[0].paths).toContain(file)
        await expect(sync.tryNow(review.reviewId, true)).rejects.toMatchObject({ status: 409, message: REVIEW_STALE })
        expectFastForwardOnly()
    })

    test.each(['replace twice', 'replace then remove', 'remove then recreate', 'remove then same'])(
        '%s shows and lands the final result',
        async (action) => {
            const { file, changed } = await changedReview()
            if (action.startsWith('remove')) {
                await queueVersion('removed', { nodes: [], edges: [] })
                // Keep exactly two queued versions: discard the earlier queued save.
                const before = plainGit(versionsDir(), 'rev-parse', 'HEAD~2').trim()
                const removed = plainGit(versionsDir(), 'rev-parse', 'HEAD').trim()
                const tree = plainGit(versionsDir(), 'rev-parse', `${removed}^{tree}`).trim()
                const message = plainGit(versionsDir(), 'log', '-1', '--format=%B', removed)
                const commit = execFileSync('git', ['commit-tree', tree, '-p', before, '-m', message], {
                    cwd: versionsDir(),
                    env: gitEnv(versionsDir(), {
                        GIT_AUTHOR_NAME: 'Cuttlely',
                        GIT_AUTHOR_EMAIL: 'system@versions.local',
                        GIT_COMMITTER_NAME: 'Cuttlely',
                        GIT_COMMITTER_EMAIL: 'system@versions.local'
                    }),
                    encoding: 'utf8'
                }).trim()
                plainGit(versionsDir(), 'reset', '--hard', commit)
                await queueVersion(action === 'remove then same' ? 'GitHub edit' : 'Final')
                if (action === 'remove then same') {
                    const exact = bareFile(bare, changed, file)
                    fs.writeFileSync(path.join(versionsDir(), file), exact)
                    plainGit(versionsDir(), 'add', file)
                    execFileSync('git', ['commit', '--amend', '--no-edit', '-q'], {
                        cwd: versionsDir(),
                        env: gitEnv(versionsDir(), {
                            GIT_AUTHOR_NAME: 'Cuttlely',
                            GIT_AUTHOR_EMAIL: 'system@versions.local',
                            GIT_COMMITTER_NAME: 'Cuttlely',
                            GIT_COMMITTER_EMAIL: 'system@versions.local'
                        })
                    })
                }
            } else if (action === 'replace then remove') await queueVersion('removed', { nodes: [], edges: [] })
            else await queueVersion('Final')
            const stopped = await sync.tryNow()
            const review = stopped.recovery!
            const rows = [...review.replace, ...review.remove]
            const row = rows.find((entry) => entry.file === file)!
            expect(row.versions).toBe(2)
            const comparison = await sync.reviewFile(review.reviewId, file)
            expect(comparison.github.text).toContain('GitHub edit')
            if (action === 'replace then remove') {
                expect(review.replace.some((entry) => entry.file === file)).toBe(false)
                expect(row.server).toBeNull()
                expect(comparison.server).toBeNull()
            } else {
                expect(review.remove.some((entry) => entry.file === file)).toBe(false)
                expect(row.server!.sha).toBe(plainGit(versionsDir(), 'rev-parse', `HEAD:${file}`).trim())
                expect(comparison.server!.text).toContain(action === 'remove then same' ? 'GitHub edit' : 'Final')
                if (action === 'remove then same') expect(row).toMatchObject({ unchanged: true, github: row.server })
            }
            expect((await sync.tryNow(review.reviewId, true)).state).toBe('up-to-date')
            const tip = bareMain(bare)!
            const names = execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', tip], {
                encoding: 'utf8',
                env: cleanEnv()
            })
            if (row.server) {
                expect(bareFile(bare, tip, file)).toBe(comparison.server!.text)
                expect(ownedPathRecords()[0].paths).toContain(file)
            } else expect(names.split('\n')).not.toContain(file)
            expect(
                execFileSync('git', ['--git-dir', bare, 'rev-list', '--count', `${changed}..${tip}`], {
                    encoding: 'utf8',
                    env: cleanEnv()
                }).trim()
            ).toBe('2')
            expectFastForwardOnly()
        }
    )

    test('final outcome participates in the sealed id and tampered replay never pushes', async () => {
        const { file, changed } = await changedReview()
        const stopped = await sync.tryNow()
        const review = stopped.recovery!
        const internal = sync as any
        const seal = jest.spyOn(internal, 'sealReview')
        await sync.tryNow()
        const [config, branch, boundary, plan] = seal.mock.calls[0] as any[]
        const removed = {
            ...plan,
            replace: plan.replace.filter((row: any) => row.file !== file),
            remove: [{ ...plan.replace[0], server: null }]
        }
        expect(internal.sealReview(config, branch, boundary, removed).reviewId).not.toBe(review.reviewId)
        await expect(sync.tryNow('f'.repeat(64), true)).rejects.toMatchObject({ status: 409 })
        jest.spyOn(internal, 'carriesVersionFiles').mockResolvedValue(true)
        const compose = internal.composeTree.bind(sync)
        let calls = 0
        jest.spyOn(internal, 'composeTree').mockImplementation(async (...args: any[]) => {
            const tree = await compose(...args)
            return ++calls > boundary.queuedCommits.length ? boundary.remoteTree : tree
        })
        const result = await sync.tryNow(review.reviewId, true)
        expect(result).toMatchObject({ state: 'stopped', message: 'The conflict changed. Try again to check the latest files.' })
        expect(bareMain(bare)).toBe(changed)
        expectFastForwardOnly()
    })

    test('a further GitHub edit consumes the old approval cleanly; a fresh review needs acknowledgement again', async () => {
        const { file } = await changedReview()
        const review = (await sync.tryNow()).recovery!
        commitGithubChange(
            bare,
            path.join(tmp, 'second-review-edit'),
            (work) => {
                const full = path.join(work, file)
                const node = JSON.parse(fs.readFileSync(full, 'utf8'))
                node.data.inputs.instructions = 'Later edit'
                fs.writeFileSync(full, JSON.stringify(node))
            },
            'Later edit'
        )
        const before = bareMain(bare)
        expect((await sync.tryNow(review.reviewId, true)).state).toBe('stopped')
        expect(bareMain(bare)).toBe(before)
        await expect(sync.tryNow(review.reviewId, true)).rejects.toMatchObject({ status: 409, message: REVIEW_STALE })
        const fresh = (await sync.tryNow()).recovery!
        expect(fresh.reviewId).not.toBe(review.reviewId)
        await expect(sync.tryNow(fresh.reviewId)).rejects.toMatchObject({ status: 409, message: REVIEW_RELOAD })
        expectFastForwardOnly()
    })

    test.each(['plain text', '[]', '{"id":"x"}'])(
        'an authentic folder with a foreign node (%s) never offers review, including Connect',
        async (content) => {
            await save('One')
            await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
            const file = nodeFile()
            const changed = commitGithubChange(
                bare,
                path.join(tmp, 'foreign-node'),
                (work) => fs.writeFileSync(path.join(work, file), content),
                'Foreign node'
            )
            await queueVersion('Two')
            const stopped = await sync.tryNow()
            expect(stopped.message).toContain('Move that file')
            expect(stopped.recovery).toBeUndefined()
            await expect(sync.tryNow('0'.repeat(64), true)).rejects.toMatchObject({ status: 409 })
            expect(bareMain(bare)).toBe(changed)
            expect(bareFile(bare, changed, file)).toBe(content)
            await sync.disconnect()
            const duplicate = makeBare(path.join(tmp, 'foreign-duplicate.git'))
            execFileSync('git', ['--git-dir', bare, 'push', '-q', `file://${duplicate}`, 'main:main'], { env: cleanEnv() })
            await expect(sync.connect({ repo: `file://${duplicate}`, token: TOKEN }, WS)).rejects.toMatchObject({
                status: 409,
                message: expect.stringContaining('Move that file')
            })
            expect((await sync.status()).connected).toBe(false)
        }
    )

    test('reviewFile uses recorded blobs, checks membership and caps binary and large content', async () => {
        const { file } = await changedReview('x'.repeat(260 * 1024))
        const review = (await sync.tryNow()).recovery!
        const side = await sync.reviewFile(review.reviewId, file)
        expect(side.github).toMatchObject({ truncated: true, binary: false })
        expect(Buffer.byteLength(side.github.text!)).toBe(256 * 1024)
        await expect(sync.reviewFile('0'.repeat(64), file)).rejects.toMatchObject({ status: 409 })
        await expect(sync.reviewFile(review.reviewId, 'README.md')).rejects.toMatchObject({ status: 404 })
        const binary = path.join(versionsDir(), 'binary-fixture')
        fs.writeFileSync(binary, Buffer.from([65, 0, 66]))
        const sha = plainGit(versionsDir(), 'hash-object', '-w', binary).trim()
        ;(sync as any).recovery.replace.find((row: any) => row.file === file).github = { sha, mode: '100644' }
        expect((await sync.reviewFile(review.reviewId, file)).github).toMatchObject({ text: null, binary: true })
        expect(sha).toMatch(/^[a-f0-9]{40}$/)
    })
})

test.each([
    ['nodes/harnessChief_0.json', '[]'],
    ['nodes/harnessChief_0.json', '{"id":"x"}'],
    ['edges.json', '{}'],
    ['layout.json', '{}'],
    ['flow.json', '{"formatVersion":2}'],
    ['nodes/unlisted.json', '{"id":"x","data":{}}'],
    ['nodes/unlisted.definition.json', '{}'],
    ['prompts/harnessChief_0.instructions.md', 'a\0b'],
    ['prompts/harnessChief_0.instructions.md', Buffer.from([0xff])],
    ['prompts/unreferenced.md', 'plain text'],
    ['notes.txt', '{}'],
    ['nodes/deep/x.json', '{"id":"x","data":{}}']
])('file-specific proof rejects %s (%s)', async (rel, content) => {
    await save('first line\nsecond line')
    const folder = proofFolder()
    const file = path.join(versionsDir(), 'flows', folder, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
    plainGit(versionsDir(), 'add', '-A')
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'Proof fixture'], {
        cwd: versionsDir(),
        env: gitEnv(versionsDir(), {
            GIT_AUTHOR_NAME: 'Cuttlely',
            GIT_AUTHOR_EMAIL: 'system@versions.local',
            GIT_COMMITTER_NAME: 'Cuttlely',
            GIT_COMMITTER_EMAIL: 'system@versions.local'
        })
    })
    expect(await (sync as any).versionFileProof('HEAD', folder, rel, new Map())).toBe(false)
})

test('genuine prompt text and edge arrays can be reviewed on a duplicated branch', async () => {
    await save('first line\nsecond line')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    await sync.disconnect()
    const duplicate = makeBare(path.join(tmp, 'prompt-duplicate.git'))
    execFileSync('git', ['--git-dir', bare, 'push', '-q', `file://${duplicate}`, 'main:main'], { env: cleanEnv() })
    const data = flow('third line\nfourth line')
    ;(data.edges as any[]).push({ id: 'edge1', source: 'harnessChief_0', target: 'harnessChief_0' })
    await queueVersion('', data)
    const stopped = await sync.connect({ repo: `file://${duplicate}`, token: TOKEN }, WS)
    const review = stopped.recovery!
    const prompt = review.replace.find((row) => row.file.startsWith(`flows/${proofFolder()}/prompts/`))!
    expect(prompt.reason).toBe('not-owned')
    expect(review.replace.some((row) => row.file.endsWith('/edges.json'))).toBe(true)
    expect((await sync.reviewFile(review.reviewId, prompt.file)).server!.text).toContain('third line')
    expect((await sync.tryNow(review.reviewId, true)).state).toBe('up-to-date')
    expect(bareFile(duplicate, bareMain(duplicate)!, prompt.file)).toContain('third line')
    expectFastForwardOnly()
})

test.each([false, true])('independent server after a README-only start (existing graft %s)', async (grafted) => {
    if (grafted) foreignCommit(bare, path.join(tmp, 'independent-base'))
    await save('Server A')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    const aTip = bareMain(bare)!
    const aDir = versionsDir()
    const aStore = getStore()
    sync.stop()
    setGithubForTests(null)
    process.env.CUTTLELY_VERSIONS_DIR = path.join(tmp, 'independent-b')
    resetForTests()
    sync = makeSync()
    setGithubForTests(sync)
    await save('Server B')
    const internal = sync as any
    const reviewCopy = jest.spyOn(internal, 'reviewCopy')
    const hold = jest.spyOn(internal, 'holdCopy')
    const commit = jest.spyOn(internal, 'commitGraft')
    if (grafted) {
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('is not the history this server has')
        })
        expect((await sync.status()).connected).toBe(false)
        expect(bareMain(bare)).toBe(aTip)
        return
    }
    const stopped = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    expect(stopped.state).toBe('stopped')
    expect(stopped.recovery!.replace.every((row) => row.reason === 'not-owned')).toBe(true)
    expect(bareMain(bare)).toBe(aTip)
    const boundary = reviewCopy.mock.calls[0][3] as any
    expect(boundary).toMatchObject({ published: null, replayFrom: null })
    expect(boundary.queuedCommits).toHaveLength(2)
    expect(await internal.clashPath(boundary.remoteTree, null, boundary.queuedCommits[0], new Set(), new Map())).toBeNull()
    expect(await internal.composeTree(boundary.remoteTree, null, boundary.queuedCommits[0], new Set(), new Map())).toBe(boundary.remoteTree)
    expect((await internal.reviewCopy(`file://${bare}`, `file://${bare}`, 'main', boundary, new Map())).kind).toBe('review')
    reviewCopy.mockClear()
    expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
    expect(reviewCopy).toHaveBeenCalledTimes(1)
    expect(reviewCopy.mock.invocationCallOrder[0]).toBeLessThan(commit.mock.invocationCallOrder[0])
    expect(hold.mock.calls.flat()).not.toContain('The conflict changed. Try again to check the latest files.')
    expect(bareRef(bare, `${bareMain(bare)}^`)).toBe(aTip)
    expect(bareFile(bare, bareMain(bare)!, 'README.md')).toBe(bareFile(bare, aTip, 'README.md'))
    const matching = {
        ...boundary,
        remoteTip: bareMain(bare),
        remoteTree: plainGit(versionsDir(), 'rev-parse', `${bareMain(bare)}^{tree}`).trim()
    }
    expect((await internal.reviewCopy(`file://${bare}`, `file://${bare}`, 'main', matching, new Map())).kind).toBe('clean')
    sync.stop()
    process.env.CUTTLELY_VERSIONS_DIR = aDir
    resetForTests()
    sync = makeSync({ store: () => aStore })
    setGithubForTests(sync)
    await save('Server A next')
    await settle()
    const stoppedA = await sync.status()
    expect(stoppedA.message).toContain('is not the history this server has')
    expect(stoppedA.recovery).toBeUndefined()
    await expect(sync.tryNow('a'.repeat(64), true)).rejects.toMatchObject({ status: 409 })
    expectFastForwardOnly()
})

test.each(['version', 'foreign', 'mixed'])('clean queued commit before a later %s clash', async (kind) => {
    await save('One')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    sync.stop()
    const other = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
    const folder = `flows/${flowFolderName({ id: other, name: 'Catering quotes' })}`
    setGithubForTests(null)
    await recordFlowVersion({ id: other, name: 'Catering quotes', flowData: JSON.stringify(flow('Their version')) }, { lookupCredentials })
    const theirs = Object.fromEntries(Object.entries(versionFiles(versionsDir())).filter(([file]) => file.startsWith(folder + '/')))
    // Keep the authentic fixture out of the queued range.
    plainGit(versionsDir(), 'reset', '--hard', 'HEAD^')
    const missing = `flows/${proofFolder()}/edges.json`
    const tip = commitGithubChange(
        bare,
        path.join(tmp, 'later-clash'),
        (work) => {
            for (const [file, content] of Object.entries(theirs)) {
                fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true })
                fs.writeFileSync(path.join(work, file), kind === 'foreign' && file.endsWith('harnessChief_0.json') ? 'foreign' : content)
            }
            if (kind === 'mixed') fs.unlinkSync(path.join(work, missing))
        },
        'Other flow on GitHub'
    )
    await queueVersion('Clean X')
    if (kind === 'mixed') await queueVersion('Another clean X')
    setGithubForTests(null)
    await recordFlowVersion({ id: other, name: 'Catering quotes', flowData: JSON.stringify(flow('Our version')) }, { lookupCredentials })
    await flushVersions()
    setGithubForTests(sync)
    const reviewCopy = jest.spyOn(sync as any, 'reviewCopy')
    const hold = jest.spyOn(sync as any, 'holdCopy')
    const commit = jest.spyOn(sync as any, 'commitGraft')
    const stopped = await sync.tryNow()
    expect(reviewCopy).toHaveBeenCalledTimes(1)
    expect(bareMain(bare)).toBe(tip)
    if (kind === 'foreign') {
        expect(stopped.recovery).toBeUndefined()
        expect(stopped.message).toContain('Move that file')
        return
    }
    const review = stopped.recovery!
    expect(review.replace).toContainEqual(expect.objectContaining({ file: `${folder}/nodes/harnessChief_0.json`, reason: 'not-owned' }))
    if (kind === 'mixed') expect(review.restore).toContain(missing)
    if (kind === 'mixed') {
        const calls = gitCalls.length
        await expect(sync.tryNow(review.reviewId)).rejects.toMatchObject({ status: 409, message: REVIEW_RELOAD })
        expect(gitCalls).toHaveLength(calls)
    }
    reviewCopy.mockClear()
    expect((await sync.tryNow(review.reviewId, true)).state).toBe('up-to-date')
    expect(reviewCopy).toHaveBeenCalledTimes(1)
    expect(reviewCopy.mock.invocationCallOrder[0]).toBeLessThan(commit.mock.invocationCallOrder[0])
    expect(hold.mock.calls.flat()).not.toContain('The conflict changed. Try again to check the latest files.')
    expect(bareFile(bare, bareMain(bare)!, `${folder}/nodes/harnessChief_0.json`)).toContain('Our version')
    expectFastForwardOnly()
})

test.each(['direct', 'graft', 'independent', 'foreign'])('Connect inspects only the proposed non-default scope (%s)', async (variant) => {
    if (variant === 'graft') foreignCommit(bare, path.join(tmp, 'scope-base'))
    await save('One')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    sync.stop()
    const refs = scopeRefs().trim().split('\n')
    const target = makeBare(path.join(tmp, 'proposed.git'))
    const url = `file://${target}`
    const branch = 'release/copy'
    if (variant === 'independent' || variant === 'foreign') {
        foreignCommit(target, path.join(tmp, 'scope-independent'), branch, {
            ...versionFiles(versionsDir()),
            ...(variant === 'foreign' ? { [nodeFile()]: 'foreign content' } : {})
        })
    } else execFileSync('git', ['--git-dir', bare, 'push', '-q', url, `main:refs/heads/${branch}`], { env: cleanEnv() })
    await queueVersion('Two')
    const internal = sync as any
    let adopting = false
    const saved = internal.config.bind(sync)
    jest.spyOn(internal, 'config').mockImplementation(async () => {
        expect(adopting).toBe(false)
        return saved()
    })
    const calls: any[][] = []
    for (const method of ['latestCopy', 'ownedPaths', 'readOwnedPaths', 'copyScope']) {
        const original = internal[method].bind(sync)
        jest.spyOn(internal, method).mockImplementation((...args: any[]) => {
            if (adopting) calls.push([method, ...args])
            return original(...args)
        })
    }
    const original = internal.adoptExisting.bind(sync)
    jest.spyOn(internal, 'adoptExisting').mockImplementation(async (...args: any[]) => {
        adopting = true
        try {
            return await original(...args)
        } finally {
            adopting = false
        }
    })
    const assert = jest.spyOn(internal, 'assertNoOverwrite')
    const pushes = gitCalls.filter((call) => call.args[0] === 'push').length
    if (variant === 'foreign') {
        await expect(sync.connect({ repo: url, branch, token: TOKEN }, WS)).rejects.toMatchObject({ status: 409 })
        expect((await sync.status()).repo).toBe(`file://${bare}`)
    } else {
        const stopped = await sync.connect({ repo: url, branch, token: TOKEN }, WS)
        expect(stopped).toMatchObject({ state: 'stopped', branch, connected: true })
        expect(stopped.recovery!.replace.every((row) => row.reason === 'not-owned')).toBe(true)
    }
    expect(assert.mock.calls[0].slice(1, 3)).toEqual([url, branch])
    expect(calls.length).toBeGreaterThan(0)
    for (const [, , scopedUrl, scopedBranch] of calls) expect([scopedUrl, scopedBranch]).toEqual([url, branch])
    for (const ref of refs) expect(scopeRefs()).toContain(ref)
    expect(gitCalls.filter((call) => call.args[0] === 'push')).toHaveLength(pushes)
})

test.each(['-analyst', '.analyst'])('filename %s is reviewed only when the serializer can produce it', async (id) => {
    const data = flow('Server')
    data.nodes[0].id = '-analyst'
    await queueVersion('', data)
    const file = `flows/${proofFolder()}/nodes/${id}.json`
    const files = versionFiles(versionsDir())
    if (id === '.analyst') {
        const original = `flows/${proofFolder()}/nodes/-analyst.json`
        files[file] = files[original]
        delete files[original]
        const manifestPath = `flows/${proofFolder()}/flow.json`
        const manifest = JSON.parse(files[manifestPath])
        manifest.nodes[0].file = 'nodes/.analyst.json'
        files[manifestPath] = JSON.stringify(manifest)
        // A local path with a leading dot cannot come from serializeFlow; use a hostile legacy fixture.
        fs.writeFileSync(path.join(versionsDir(), file), JSON.stringify({ id, data: {} }))
        plainGit(versionsDir(), 'add', '-A')
        execFileSync('git', ['commit', '-q', '-m', 'Hostile filename fixture'], { cwd: versionsDir(), env: noteAuthorEnv() })
    }
    files[file] = JSON.stringify({ id, data: { inputs: { instructions: 'GitHub' } } })
    foreignCommit(bare, path.join(tmp, 'filename-proof'), 'main', files)
    const before = bareMain(bare)
    if (id === '.analyst') {
        await expect(sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining('Move that file')
        })
        expect((await sync.status()).recovery).toBeUndefined()
    } else {
        const stopped = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
        expect(stopped.recovery!.replace).toContainEqual(expect.objectContaining({ file, reason: 'not-owned' }))
        expect((await sync.tryNow(stopped.recovery!.reviewId, true)).state).toBe('up-to-date')
        expectFastForwardOnly()
    }
    if (id === '.analyst') expect(bareMain(bare)).toBe(before)
})

test('the kept root README never reaches proof or any review list', async () => {
    await save('One')
    foreignCommit(bare, path.join(tmp, 'kept-proof'))
    const proof = jest.spyOn(sync as any, 'versionFileProof')
    const stopped = await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    expect(stopped.state).toBe('up-to-date')
    expect(stopped.recovery).toBeUndefined()
    expect(proof).not.toHaveBeenCalled()
    expect(bareFile(bare, bareMain(bare)!, 'README.md')).toBe('# made on GitHub\n')
})

test.each([undefined, false, true])('missing-only review preserves approval contract (%s)', async (ack) => {
    await save('One')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    const file = `flows/${proofFolder()}/edges.json`
    commitGithubChange(bare, path.join(tmp, 'missing-ack'), (work) => fs.unlinkSync(path.join(work, file)), 'Missing edge file')
    await queueVersion('Two')
    const review = (await sync.tryNow()).recovery!
    expect(review.replace).toEqual([])
    expect(review.remove).toEqual([])
    expect((await sync.tryNow(review.reviewId, ack)).state).toBe('up-to-date')
    expectFastForwardOnly()
})

test('one approval covers all four lists and an old client consumes nothing', async () => {
    const retired = '8e2a1b3c-bbbb-cccc-dddd-eeeeffff0000'
    const removed = '9f3b2c4d-cccc-dddd-eeee-ffff00001111'
    const added = 'a04c3d5e-dddd-eeee-ffff-000011112222'
    const saveOther = async (id: string, text: string) => {
        setGithubForTests(null)
        await recordFlowVersion({ id, name: 'Other', flowData: JSON.stringify(flow(text)) }, { lookupCredentials })
        await flushVersions()
        setGithubForTests(sync)
    }
    await save('One')
    await saveOther(retired, 'Retired')
    await saveOther(removed, 'To remove')
    await sync.connect({ repo: `file://${bare}`, token: TOKEN }, WS)
    sync.stop()
    await saveOther(added, 'Their version')
    const folderOf = (id: string) => `flows/${flowFolderName({ id, name: 'Other' })}`
    const theirs = Object.fromEntries(
        Object.entries(versionFiles(versionsDir())).filter(([file]) => file.startsWith(folderOf(added) + '/'))
    )
    plainGit(versionsDir(), 'reset', '--hard', 'HEAD^')
    const tip = commitGithubChange(
        bare,
        path.join(tmp, 'all-lists'),
        (work) => {
            fs.rmSync(path.join(work, folderOf(retired)), { recursive: true })
            fs.unlinkSync(path.join(work, `flows/${proofFolder()}/edges.json`))
            const file = path.join(work, folderOf(removed), 'nodes/harnessChief_0.json')
            const node = JSON.parse(fs.readFileSync(file, 'utf8'))
            node.data.inputs.instructions = 'Edited before removal'
            fs.writeFileSync(file, JSON.stringify(node))
            for (const [file, content] of Object.entries(theirs)) {
                fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true })
                fs.writeFileSync(path.join(work, file), content)
            }
        },
        'Mixed changes'
    )
    setGithubForTests(null)
    await recordFlowDeletion({ id: retired, name: 'Other' })
    await queueVersion('Two')
    setGithubForTests(null)
    await recordFlowDeletion({ id: removed, name: 'Other' })
    await saveOther(added, 'Our version')
    const review = (await sync.tryNow()).recovery!
    for (const list of [review.restore, review.keepDeleted, review.replace, review.remove]) expect(list.length).toBeGreaterThan(0)
    const refs = scopeRefs()
    const before = gitCalls.length
    const body = jest.spyOn(sync as any, 'syncBody')
    await expect(sync.tryNow(review.reviewId)).rejects.toMatchObject({ status: 409, message: REVIEW_RELOAD })
    expect(body).not.toHaveBeenCalled()
    expect(gitCalls).toHaveLength(before)
    expect(scopeRefs()).toBe(refs)
    expect(bareMain(bare)).toBe(tip)
    expect((await sync.status()).recovery!.reviewId).toBe(review.reviewId)
    expect((await sync.tryNow(review.reviewId, true)).state).toBe('up-to-date')
    expectFastForwardOnly()
})

test('several drifted files and queued versions use one final review', async () => {
    const { file, changed } = await changedReview()
    const layout = `flows/${proofFolder()}/layout.json`
    const edited = commitGithubChange(
        bare,
        path.join(tmp, 'layout-drift'),
        (work) => {
            const full = path.join(work, layout)
            const data = JSON.parse(fs.readFileSync(full, 'utf8'))
            data.nodes.harnessChief_0.position.x = 91
            fs.writeFileSync(full, JSON.stringify(data))
        },
        'Edit layout on GitHub'
    )
    const data = flow('Final')
    data.nodes[0].position.x = 12
    await queueVersion('', data)
    const stopped = await sync.tryNow()
    const review = stopped.recovery!
    expect(review.replace.map((row) => row.file).sort()).toEqual([file, layout].sort())
    expect(review.replace.every((row) => row.reason === 'changed-on-github')).toBe(true)
    expect(bareMain(bare)).toBe(edited)
    expect((await sync.tryNow(review.reviewId, true)).state).toBe('up-to-date')
    expect(bareFile(bare, bareMain(bare)!, file)).toContain('Final')
    expect(JSON.parse(bareFile(bare, bareMain(bare)!, layout)).nodes.harnessChief_0.position.x).toBe(12)
    expect(
        execFileSync('git', ['--git-dir', bare, 'rev-list', '--count', `${edited}..${bareMain(bare)}`], {
            encoding: 'utf8',
            env: cleanEnv()
        }).trim()
    ).toBe('2')
    expect(bareFile(bare, changed, file)).toContain('GitHub edit')
    expectFastForwardOnly()
})
