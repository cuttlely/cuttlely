// Optional copy of version history to a GitHub repository.
//
// History stays a local Git repo. When an owner connects a repository in Settings, every new
// version is copied to the selected repository branch in the background. Copying never blocks or fails a save, a Publish or a Roll back:
// it runs after the version is committed, one copy at a time, and retries on its own when GitHub
// cannot be reached.
//
// Safety rules:
// - The token is a normal Cuttlely credential (Github API) in the owner's workspace, so it is
//   encrypted like every credential and can be changed on the Credentials page. The connection file,
//   inside the repo's .git folder (never committed), holds only the credential's id and name.
//   The token is never logged or returned.
// - Flow credentials are never copied: versions hold each credential's name and type only, so
//   another server maps them by name to its own Credentials.
// - The token reaches git only through the child's environment, as an HTTP header scoped to the
//   repository URL. It is never on a command line, in a remote URL, or in the repo config.
// - No force push, ever. A repository that already has history gets the version files in new
//   commits on top of that history, and only when that update fast-forwards. Files added on GitHub
//   later stay: the next copy adds versions on top of them. A version path this server wrote can
//   advance while its bytes and mode are unchanged. A path that would replace a different existing
//   file stops the copy. History that does not descend from this server's copy stops the copy too.
// - Before each copy, the commits being copied are checked for secret-shaped text again.
import { execFile, spawn } from 'child_process'
import { createHash, randomBytes } from 'crypto'
import readline from 'readline'
import fs from 'fs'
import path from 'path'
import {
    validGithubBranch,
    isLegacyChain,
    legacyEnvironments,
    parseEnvironmentFile,
    parseEnvironmentsAllowingLegacy,
    syncPlan,
    environmentListFingerprint,
    sourceTitle,
    type EnvironmentConfig,
    type NamedEnvironment,
    type SyncPlan
} from './environments'
import { gitEnv, runGit, VersionStore } from './store'
import { flowFolderName } from './serialize'
import { scanForSecrets } from './secrets'
import { readTrailer, trailerLine } from './trailers'
import {
    GITHUB_COM,
    GithubEndpoint,
    GithubError,
    endpointAllows,
    enterpriseApiRequest,
    githubEndpoint,
    pinnedRequest,
    resolveGithubHost,
    safeApiRoute,
    type ResolvedAddress
} from './githubHost'

export { validGithubBranch } from './environments'

export type ServerRole = 'dev' | 'prod' | null
export type { NamedEnvironment }

export type GithubState = 'off' | 'not-connected' | 'up-to-date' | 'waiting' | 'copying' | 'retrying' | 'stopped'

// LIST_UNREADABLE is the environment file. CONNECTION_UNREADABLE is the connection file.
export type GithubStatusCode = 'LIST_UNREADABLE' | 'CONNECTION_UNREADABLE' | null

export interface CopyReviewPath {
    file: string
    reason: 'not-owned' | 'changed-on-github'
    github: TreeEntry
    server: TreeEntry | null
    modeOnly: boolean
    unchanged: boolean
    versions: number
}

export interface CopyReview {
    reviewId: string
    remote: string
    local: string
    restore: string[]
    keepDeleted: string[]
    replace: CopyReviewPath[]
    remove: CopyReviewPath[]
}

export interface GithubStatus {
    recovery?: CopyReview
    // History is on. With history off there is nothing to copy.
    enabled: boolean
    connected: boolean
    // The Github API credential that holds the token. Never the token itself.
    credential: { id: string; name: string } | null
    repo: string | null
    url: string | null
    state: GithubState
    // One plain sentence for the screen. Never holds the token or raw git output.
    message: string
    // Which failure `message` is, when two sentences both say something could not be read. Null otherwise.
    code: GithubStatusCode
    // Versions saved on this server that are not on GitHub yet. Null when not known.
    waiting: number | null
    lastCopiedAt: string | null
    lastCopiedVersion: string | null
    nextTryAt: string | null
    connectedAt: string | null
    // Which environment this server is: a server identity from `environments`, or null.
    environment: string | null
    // Promotion order. A saved Dev or Prod label with no list is dev, then prod.
    environments: NamedEnvironment[]
    // This server promotes versions from the previous environment.
    promotes: boolean
    // What this server does with the repository. copy: its published versions are copied there (the first
    // environment, a middle one, or no label). read: it only reads new versions from the previous one (the last).
    role: 'copy' | 'read'
    // Prod: when it last read the repository, and the newest version it found there. Null on Dev.
    lastCheckedAt: string | null
    incomingVersion: string | null
    // The GitHub host this connection uses. Null when nothing is connected. Absent on older files means github.com.
    host: string | null
    branch?: string | null
}

// A repository the token can write to, for the picker.
export interface GithubRepoChoice {
    repo: string
    private: boolean
    // GitHub reports no content yet. Empty repositories still connect. A repository that already
    // has files can connect too: the copy adds version files beside them without replacing a different path.
    empty: boolean
    pushedAt: string | null
}

export interface GithubRepoList {
    account: string
    repos: GithubRepoChoice[]
}

export { GithubError }
export type { GithubEndpoint }

interface SavedConfig {
    version: 1
    repo: string
    // Optional for older connections, which continue using main.
    branch?: string
    // A Github API credential in this workspace. The token stays in Credentials.
    credential: { id: string; name: string; workspaceId: string }
    connectedAt: string
    // The address copies go to, as resolved when connecting. If the settings now resolve the repository
    // somewhere else (the test stand-in was turned on or off, or the host no longer matches), copying stops
    // instead of retargeting.
    remote?: string
    // The host this connection was saved for. Absent on a connection saved before custom hosts: github.com.
    host?: string
}

interface ActiveConfig {
    repo: string
    url: string
    token: string
    credential: { id: string; name: string; workspaceId: string }
    connectedAt: string | null
    endpoint: GithubEndpoint
}

export interface GithubCredentialStore {
    // `host` is the GitHub host this token was saved for. Null on a credential saved before custom hosts,
    // which is github.com. The token is not sent to any other host.
    get(id: string, workspaceId: string): Promise<{ id: string; name: string; token: string; host?: string | null } | null>
    create(input: { name: string; token: string; workspaceId: string; host?: string }): Promise<{ id: string; name: string }>
}

export interface GithubDeps {
    withStorage?: <T>(work: () => Promise<T>) => Promise<T>
    store: () => VersionStore
    enabled: () => boolean
    // Github API credentials in Credentials. get answers null for any other id, type or workspace.
    credentials: GithubCredentialStore
    log?: (message: string) => void
    now?: () => number
    // Wait after a new version before copying, so a burst of saves is one copy.
    debounceMs?: number
    // Waits between failed tries, in order. The last one repeats.
    retryMs?: number[]
    // Test hook: sees every git argument list, so a test can prove the token is never on one.
    onGit?: (args: string[], env: Record<string, string>) => void
    // The GitHub REST API. Tests pass a stub, so no test talks to GitHub.
    fetch?: typeof fetch
    // Prod: how often to look for new versions from Dev.
    checkEveryMs?: number
    // Test hook: replaces git for network commands. Production uses git on PATH.
    command?: (args: string[], env: Record<string, string>, timeoutMs: number) => Promise<NetResult>
    // Test hook: pauses after a network command has completed and before its result is handled.
    afterGit?: (args: string[], result: NetResult) => Promise<void>
    // Test hook: resolves a custom GitHub host. Production uses DNS.
    lookup?: (hostname: string) => Promise<ResolvedAddress[]>
}

// The Github API credential type that already exists in Credentials.
export const GITHUB_CREDENTIAL = 'githubApi'
const CONFIG_FILE = 'versions-github.json'
const ROLE_FILE = 'versions-environment.json'
const API = 'https://api.github.com'
const API_TIMEOUT_MS = 15_000
// The picker reads at most this many pages of 100 repositories.
const REPO_PAGES = 10
const PUSHED_REF = 'refs/versions/github'
// Prod: the newest versions read from Dev through the repository. Local main and the work tree are never touched.
export const INCOMING_REF = 'refs/versions/incoming'
// Each read lands here first and moves to INCOMING_REF only if the connection is still the same one.
const INCOMING_NEXT_REF = 'refs/versions/incoming-next'
// The publisher's environment list, as a note on the copied commit. Not a force-push of history.
const ENVIRONMENT_NOTE_REMOTE = 'refs/notes/commits'
const ENVIRONMENT_NOTE_LOCAL = 'refs/notes/environment-list'
const LIST_MISMATCH =
    "This server's environment list does not match the list used to publish these versions. Save the same list on every server, then select Try again."
const LIST_UNREADABLE = 'The environment list could not be read. Save it again.'
const CONNECTION_UNREADABLE = 'The saved GitHub connection could not be read. Disconnect and connect again.'
const LIST_STILL_VALID = 'The environment list on this server is still valid, so it was not replaced.'

const statusCode = (message: string): GithubStatusCode =>
    message === LIST_UNREADABLE ? 'LIST_UNREADABLE' : message === CONNECTION_UNREADABLE ? 'CONNECTION_UNREADABLE' : null
const LIST_UNVERIFIED = 'These versions have no environment list recorded yet, so nothing new is offered.'
const LIST_NOTE_FAILED = 'Could not record the environment list with this copy.'
const PICK_ENVIRONMENT = "Pick this server's environment. Nothing is copied until you do."
// A second publisher can land its note between our fetch and our push. Retry that race a few times, then stop.
const NOTE_PUSH_ATTEMPTS = 4
const NOTE_REMOTE_CACHE = 'refs/notes/remote-list'
// The previous environment's tip, fetched while connecting. It is not offered until the note on it matches.
const CONNECT_SOURCE_REF = 'refs/versions/connect-source'
// The remote commit the last graft pushed. Absent when this server pushes its own commits directly.
const GRAFT_REF = 'refs/versions/github-remote'
// The newest commit this server copied to each repository/branch. These scoped refs survive
// Disconnect, unlike the active-connection refs above, so a reset cannot be adopted later.
const LATEST_COPY_REF_PREFIX = 'refs/versions/github-latest'
// A blob paired with each latest-copy ref records the paths whose current remote entries this server wrote.
// The two refs move in one transaction and both survive Disconnect.
const OWNED_PATH_REF_PREFIX = 'refs/versions/github-owned'
// An attempted copy is prepared before the network write. If the write lands but its answer is lost,
// this scoped record lets a retry retain the exact intended ownership set. It survives Disconnect.
const PENDING_COPY_REF_PREFIX = 'refs/versions/github-pending'
// A fetched remote tip, dropped before the connection is saved.
const ADOPT_REF = 'refs/versions/adopt'
// Every history repo starts with this file. An existing one on GitHub is kept as it is, in any capitalization.
const KEPT_PATH = 'README.md'
// A tree with no files. Used when this server created the history, so no pre-existing file needs protecting.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const FLOW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VERSION_KINDS = new Set(['create', 'save', 'delete', 'restore', 'publish', 'rollback', 'promote'])
type TreeEntry = { mode: string; sha: string }
type IndexedTree = { files: Map<string, TreeEntry>; folded: Map<string, string> }
type OwnedPathRecord = { version: 1; latest: string; paths: string[] }
type PendingCopyRecord = { version: 1; base: string | null; latest: string; paths: string[] }
type PathClash = { file: string; kind: 'different' | 'missing'; reason?: 'foreign' | CopyReviewPath['reason'] }
interface ReplayBoundary {
    remoteTip: string
    remoteTree: string
    published: string | null
    replayFrom: string | null
    queuedCommits: readonly string[]
    localHead: string
    owned: ReadonlySet<string>
    latestCopy: string | null
}
type CopyPlan =
    | { kind: 'clean' }
    | { kind: 'blocked'; clash: PathClash }
    | {
          kind: 'review'
          first: PathClash
          restore: string[]
          keepDeleted: string[]
          replace: CopyReviewPath[]
          remove: CopyReviewPath[]
          approvedMissing: ReadonlySet<string>
          approvedReplace: ReadonlyMap<string, TreeEntry>
      }
type VersionProofCache = Map<string, Promise<any>>

const sameTreeEntry = (left: TreeEntry, right: TreeEntry): boolean => left.mode === right.mode && left.sha === right.sha

interface ActivePlan extends SyncPlan {
    invalid: boolean
    environments: NamedEnvironment[]
    environment: string | null
    // Set only for the connect-time copy: the source tip whose note already matched this list.
    verifiedSource: string | null
}

const NOTE_ENV = {
    GIT_AUTHOR_NAME: 'Cuttlely',
    GIT_AUTHOR_EMAIL: 'system@versions.local',
    GIT_COMMITTER_NAME: 'Cuttlely',
    GIT_COMMITTER_EMAIL: 'system@versions.local'
}
const DEFAULT_CHECK_EVERY_MS = 120_000
const DEFAULT_RETRY_MS = [30_000, 60_000, 120_000, 300_000, 600_000, 900_000]
const NETWORK_TIMEOUT_MS = 60_000
const CHECK_TIMEOUT_MS = 20_000

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const NAME = /^[A-Za-z0-9._-]{1,100}$/

function isOn(value: string | undefined): boolean {
    return ['on', 'true', '1', 'yes'].includes(
        String(value ?? '')
            .trim()
            .toLowerCase()
    )
}

// Test stand-in for GitHub, for end-to-end runs without an account: with CUTTLELY_GITHUB_TEST_ROOT set
// (and CUTTLELY_GITHUB_ALLOW_FILE_REMOTES=on), owner/name is the bare repository <root>/owner/name.git,
// and CUTTLELY_GITHUB_TEST_API replaces https://api.github.com. Never set on a real server.
function testRoot(): string | null {
    const root = String(process.env.CUTTLELY_GITHUB_TEST_ROOT || '').trim()
    return root && isOn(process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES) && path.isAbsolute(root) ? root : null
}

function apiBase(): string {
    const test = String(process.env.CUTTLELY_GITHUB_TEST_API || '').trim()
    return test && testRoot() ? test.replace(/\/+$/, '') : API
}

function trimTrailingSlashes(value: string): string {
    let end = value.length
    while (end > 0 && value[end - 1] === '/') end--
    return end === value.length ? value : value.slice(0, end)
}

function withoutGitSuffix(value: string): string {
    if (value.length < 4 || value[value.length - 4] !== '.') return value
    const suffix = value.slice(value.length - 3)
    if (suffix[0] !== 'g' && suffix[0] !== 'G') return value
    if (suffix[1] !== 'i' && suffix[1] !== 'I') return value
    if (suffix[2] !== 't' && suffix[2] !== 'T') return value
    return value.slice(0, -4)
}

function isLineEnd(ch: string): boolean {
    return ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029'
}

// The whitespace set a JavaScript regular expression uses for \s, one character at a time.
function isJsWhitespace(ch: string): boolean {
    const c = ch.charCodeAt(0)
    return (
        c === 0x20 ||
        c === 0x09 ||
        c === 0x0a ||
        c === 0x0b ||
        c === 0x0c ||
        c === 0x0d ||
        c === 0x00a0 ||
        c === 0x1680 ||
        (c >= 0x2000 && c <= 0x200a) ||
        c === 0x2028 ||
        c === 0x2029 ||
        c === 0x202f ||
        c === 0x205f ||
        c === 0x3000 ||
        c === 0xfeff
    )
}

// "rejected", then whitespace, then "main" later on that same line. The text is already lower case.
// Walking forward once stays linear when the gap before "main" is a long run of spaces.
function rejectedThenMain(text: string): boolean {
    const needle = 'rejected'
    let from = 0
    while (from <= text.length - needle.length) {
        const at = text.indexOf(needle, from)
        if (at < 0) return false
        let i = at + needle.length
        if (i >= text.length || !isJsWhitespace(text[i])) {
            from = at + needle.length
            continue
        }
        while (i < text.length && isJsWhitespace(text[i])) i++
        let lineEnd = i
        while (lineEnd < text.length && !isLineEnd(text[lineEnd])) lineEnd++
        if (text.slice(i, lineEnd).includes('main')) return true
        from = at + needle.length
    }
    return false
}

// "owner/repo", "https://<host>/owner/repo" or ".../repo.git" becomes owner/repo and its HTTPS URL.
// The host defaults to github.com. A local bare repo (file:///path) is accepted only with
// CUTTLELY_GITHUB_ALLOW_FILE_REMOTES=on, for tests. The test stand-in rewrites owner/name only for github.com.
export function parseRepo(input: string, endpoint: GithubEndpoint = GITHUB_COM): { repo: string; url: string } {
    const text = String(input ?? '').trim()
    if (!text) throw new GithubError(400, 'Enter the repository as owner/name, for example acme/cuttlely-flows.')
    if (text.startsWith('file://')) {
        if (!isOn(process.env.CUTTLELY_GITHUB_ALLOW_FILE_REMOTES)) {
            throw new GithubError(400, 'Enter a GitHub repository as owner/name, for example acme/cuttlely-flows.')
        }
        const local = text.slice('file://'.length)
        if (!path.isAbsolute(local) || /[\0\n\r]/.test(local)) throw new GithubError(400, 'A file:// repository needs an absolute path.')
        return { repo: text, url: text }
    }
    let rest = text
    if (/^[a-z]+:\/\//i.test(text) || text.includes('@')) {
        let parsed: URL
        try {
            const href = endpoint.kind === 'github.com' ? text.replace(/^https:\/\/www\.github\.com(?=\/)/i, 'https://github.com') : text
            parsed = new URL(href)
        } catch {
            throw new GithubError(400, repoAddressMessage(endpoint))
        }
        if (parsed.search || parsed.hash || parsed.username || parsed.password || !endpointAllows(parsed.toString(), endpoint)) {
            throw new GithubError(400, repoAddressMessage(endpoint))
        }
        rest = trimTrailingSlashes(parsed.pathname).replace(/^\/+/, '')
    }
    rest = withoutGitSuffix(trimTrailingSlashes(rest))
    const parts = rest.split('/')
    if (parts.length !== 2) throw new GithubError(400, 'Enter the repository as owner/name, for example acme/cuttlely-flows.')
    const [owner, name] = parts
    if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') {
        throw new GithubError(400, 'That is not a valid GitHub owner/name.')
    }
    const root = endpoint.kind === 'github.com' ? testRoot() : null
    if (root) return { repo: `${owner}/${name}`, url: `file://${path.join(root, owner, `${name}.git`)}` }
    return { repo: `${owner}/${name}`, url: `${endpoint.gitOrigin}/${owner}/${name}.git` }
}

function repoAddressMessage(endpoint: GithubEndpoint): string {
    if (endpoint.kind === 'github.com') {
        return 'Enter a github.com repository as owner/name or as its https://github.com address.'
    }
    return `Enter the repository as owner/name or as its ${endpoint.gitOrigin}/owner/name address.`
}

function scopedRemote(env: Record<string, string>): string {
    const key = env.GIT_CONFIG_KEY_0 || ''
    const prefix = 'http.'
    const suffix = '.extraHeader'
    if (!key.startsWith(prefix) || !key.endsWith(suffix)) return ''
    return key.slice(prefix.length, key.length - suffix.length)
}

function endpointForUrl(url: string): GithubEndpoint {
    if (endpointAllows(url, GITHUB_COM)) return GITHUB_COM
    return githubEndpoint(new URL(url).host)
}

// The name for a credential made from a pasted token: what the owner typed, or "GitHub: owner/name".
export function credentialLabel(name: string | undefined, repo: string): string {
    const typed = String(name ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 100)
    if (typed) return typed
    return `GitHub: ${repo.startsWith('file://') ? 'test repository' : repo}`.slice(0, 100)
}

export function checkToken(token: string): string {
    const value = String(token ?? '').trim()
    if (!value) throw new GithubError(400, 'Paste a GitHub token.')
    if (value.length > 400 || /\s/.test(value) || /[^\x21-\x7e]/.test(value)) {
        throw new GithubError(400, 'That does not look like a GitHub token. Paste the token exactly as GitHub shows it.')
    }
    return value
}

// Removes the token and anything secret-shaped from text before it is logged.
export function scrub(text: string, token?: string): string {
    let out = String(text ?? '')
    if (token) {
        out = out.split(token).join('[token]')
        const header = Buffer.from(`x-access-token:${token}`).toString('base64')
        out = out.split(header).join('[token]')
    }
    return out
        .replace(/(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '[token]')
        .replace(/(authorization:\s*)(\S+\s+)?\S+/gi, '$1[hidden]')
        .replace(/(https?:\/\/)[^/\s:@]+:[^@\s]+@/gi, '$1[hidden]@')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(' ')
        .slice(0, 300)
}

type Failure = { kind: 'diverged' | 'protected' | 'auth' | 'network' | 'other'; message: string; retry: boolean }

export function classifyFailure(stderr: string, repo: string, timedOut = false): Failure {
    const text = String(stderr || '').toLowerCase()
    if (timedOut) {
        return { kind: 'network', retry: true, message: `Could not reach GitHub in time to copy to ${repo}.` }
    }
    // GH006 is a classic branch protection rule, GH013 a repository ruleset.
    if (/gh006|gh013|protected branch|branch protection|rule violations|ruleset/.test(text)) {
        return {
            kind: 'protected',
            retry: false,
            message: `GitHub refused the copy because a rule on ${repo} protects it. Let this token update the repository, or turn the rule off for it, then select Try again.`
        }
    }
    if (
        text.includes('non-fast-forward') ||
        text.includes(['fetch', 'first'].join(' ')) ||
        text.includes('[rejected]') ||
        text.includes('updates were rejected') ||
        rejectedThenMain(text)
    ) {
        return {
            kind: 'diverged',
            retry: true,
            message: `${repo} on GitHub changed while Cuttlely was copying. Cuttlely never overwrites GitHub.`
        }
    }
    if (
        /authentication failed|invalid username or password|could not read username|repository not found|not found|permission to .* denied|403|401|access denied|bad credentials/.test(
            text
        )
    ) {
        return {
            kind: 'auth',
            retry: true,
            message: `GitHub did not accept the token for ${repo}, or the repository is not there. Check that the token can read and write Contents on it.`
        }
    }
    if (/could not resolve host|unable to access|connection|timed out|network|ssl|tls|proxy|temporary failure/.test(text)) {
        return { kind: 'network', retry: true, message: `Could not reach GitHub to copy to ${repo}.` }
    }
    return { kind: 'other', retry: true, message: `GitHub did not take the copy to ${repo}.` }
}

// Prod reads the repository and never writes to it, so only these can go wrong.
export function classifyReadFailure(stderr: string, repo: string, timedOut = false): Failure | { kind: 'empty' } {
    const text = String(stderr || '').toLowerCase()
    if (timedOut) return { kind: 'network', retry: true, message: `Could not reach GitHub in time to look for new versions in ${repo}.` }
    if (/could(n.t| not) find remote ref/.test(text)) return { kind: 'empty' }
    if (
        /authentication failed|invalid username or password|could not read username|repository not found|not found|permission to .* denied|403|401|access denied|bad credentials/.test(
            text
        )
    ) {
        return {
            kind: 'auth',
            retry: true,
            message: `GitHub did not accept the token for ${repo}, or the repository is not there. Check that the token can read Contents on it.`
        }
    }
    if (/could not resolve host|unable to access|connection|timed out|network|ssl|tls|proxy|temporary failure/.test(text)) {
        return { kind: 'network', retry: true, message: `Could not reach GitHub to look for new versions in ${repo}.` }
    }
    return { kind: 'other', retry: true, message: `GitHub did not answer when looking for new versions in ${repo}.` }
}

// Basic auth as an HTTP header, scoped to the repository URL, passed only in the child's environment.
// Redirects are off, so the header cannot follow a 3xx to another host. TLS verification stays on.
export function authEnv(url: string, token: string): Record<string, string> {
    if (!/^https:\/\//i.test(url)) return {}
    let origin = ''
    try {
        origin = new URL(url).origin
    } catch {
        return {}
    }
    const header = Buffer.from(`x-access-token:${token}`).toString('base64')
    return {
        GIT_CONFIG_COUNT: '3',
        GIT_CONFIG_KEY_0: `http.${url}.extraHeader`,
        GIT_CONFIG_VALUE_0: `Authorization: Basic ${header}`,
        GIT_CONFIG_KEY_1: 'http.followRedirects',
        GIT_CONFIG_VALUE_1: 'false',
        GIT_CONFIG_KEY_2: `http.${origin}.sslVerify`,
        GIT_CONFIG_VALUE_2: 'true',
        GIT_ASKPASS: '',
        SSH_ASKPASS: '',
        GIT_HTTP_LOW_SPEED_LIMIT: '1000',
        GIT_HTTP_LOW_SPEED_TIME: '30'
    }
}

interface NetResult {
    ok: boolean
    stdout: string
    stderr: string
    timedOut: boolean
}

export class GithubSync {
    private readonly deps: GithubDeps
    private state: GithubState = 'waiting'
    private message = ''
    private lastCopiedAt: string | null = null
    private lastCopiedVersion: string | null = null
    private nextTryAt: number | null = null
    private failures = 0
    private timer: NodeJS.Timeout | null = null
    private running: Promise<void> | null = null
    private again = false
    private generation = 0
    private known = false
    private lastCheckedAt: string | null = null
    // A non-retryable copy failure. Reads keep polling, but the copy stays stopped until Try again, disconnect, or connect.
    private copyHold: string | null = null
    private recovery?: CopyReview
    // The commit and list fingerprint whose note was read back from the remote. A later pass still reads it again.
    private notedHead: string | null = null
    private notedFingerprint: string | null = null
    // connect and setEnvironment share this until the connect-time copy finishes, so the list cannot change under the check.
    private envGate: Promise<void> = Promise.resolve()
    // The plan connect already checked. The connect-time copy uses it instead of reading the file again.
    private pinnedPlan: ActivePlan | null = null

    constructor(deps: GithubDeps) {
        this.deps = deps
    }

    private now(): number {
        return this.deps.now ? this.deps.now() : Date.now()
    }

    private log(message: string): void {
        if (this.deps.log) this.deps.log(message)
    }

    private configPath(): string {
        return path.join(this.deps.store().dir, '.git', CONFIG_FILE)
    }

    private readSaved(): SavedConfig | null {
        const file = this.configPath()
        if (!fs.existsSync(file)) return null
        try {
            const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
            if (typeof saved?.repo !== 'string' || typeof saved?.credential?.id !== 'string') throw new Error('bad file')
            if (saved.branch !== undefined && !validGithubBranch(saved.branch)) throw new Error('bad branch')
            if (saved.host !== undefined && typeof saved.host !== 'string') throw new Error('bad file')
            if (typeof saved.host === 'string') githubEndpoint(saved.host)
            return saved
        } catch {
            throw new GithubError(409, CONNECTION_UNREADABLE)
        }
    }

    // A repository is connected (it may be stopped). Reads no credential.
    isConnected(): boolean {
        return fs.existsSync(this.configPath())
    }

    // The connection in use, with the token read from its credential.
    async config(): Promise<ActiveConfig | null> {
        const saved = this.readSaved()
        if (!saved) return null
        const endpoint = this.savedEndpoint(saved)
        const parsed = parseRepo(saved.repo, endpoint)
        if (saved.remote && saved.remote !== parsed.url) {
            throw new GithubError(
                409,
                `${saved.repo} now points somewhere other than where it was connected, so nothing is copied. Disconnect and connect again.`
            )
        }
        const found = await this.deps.credentials.get(saved.credential.id, saved.credential.workspaceId)
        if (!found) {
            throw new GithubError(
                409,
                `The GitHub credential "${saved.credential.name}" is no longer in Credentials, so nothing is copied. Pick or add a GitHub credential to keep copying.`
            )
        }
        if (!found.token) {
            throw new GithubError(
                409,
                `The GitHub credential "${found.name}" has no access token. Add one on the Credentials page, then select Try again.`
            )
        }
        this.credentialHost(found, endpoint)
        return {
            ...parsed,
            token: found.token,
            credential: { ...saved.credential, name: found.name },
            connectedAt: saved.connectedAt || null,
            endpoint
        }
    }

    // A token pasted now, or the one in a saved Github API credential of this workspace.
    private async tokenFrom(input: { token?: string; credentialId?: string }, workspaceId: string | undefined, endpoint: GithubEndpoint) {
        if (input?.credentialId) {
            if (!workspaceId) throw new GithubError(400, 'No active workspace.')
            const found = await this.deps.credentials.get(String(input.credentialId), workspaceId)
            if (!found) throw new GithubError(404, 'That GitHub credential is not in this workspace.')
            if (!found.token) throw new GithubError(400, `The GitHub credential "${found.name}" has no access token.`)
            this.credentialHost(found, endpoint)
            return { token: found.token, credential: { id: found.id, name: found.name } }
        }
        return { token: checkToken(String(input?.token ?? '')), credential: null }
    }

    private savedEndpoint(saved: SavedConfig): GithubEndpoint {
        try {
            return githubEndpoint(saved.host ?? '')
        } catch {
            throw new GithubError(409, CONNECTION_UNREADABLE)
        }
    }

    // The host a saved token may be sent to. A credential with no host was saved for github.com.
    // A mismatch throws before the caller puts the token on a request.
    private credentialHost(found: { host?: string | null }, endpoint: GithubEndpoint): void {
        let bound: GithubEndpoint
        try {
            bound = githubEndpoint(found.host ?? '')
        } catch {
            throw new GithubError(
                400,
                'That saved sign-in does not name a usable GitHub host. Paste a new token. The saved token was not sent.'
            )
        }
        if (!found.host) bound = GITHUB_COM
        if (bound.host !== endpoint.host) {
            throw new GithubError(
                400,
                `That saved sign-in is for ${bound.host}. Paste a token issued by ${endpoint.host}. The saved token was not sent.`
            )
        }
    }

    private reachMessage(endpoint: GithubEndpoint): string {
        return endpoint.kind === 'github.com'
            ? 'Could not reach GitHub. Check that this server can reach github.com, then try again.'
            : `Could not reach ${endpoint.host}. Check the host name and that this server can reach it, then try again.`
    }

    // Confirms an https URL belongs to this host, then resolves a custom host and refuses a blocked address.
    // github.com and the local test stand-in skip the lookup, so the default path stays as it was.
    private async pinDestination(url: string, endpoint: GithubEndpoint): Promise<ResolvedAddress | null> {
        if (!endpointAllows(url, endpoint)) {
            throw new GithubError(400, `That address is not on ${endpoint.host}, so the token was not sent.`)
        }
        if (endpoint.kind === 'github.com') return null
        const hostname = new URL(url).hostname
        return resolveGithubHost(hostname, this.deps.lookup)
    }

    private async git(args: string[], env: Record<string, string> = {}, timeoutMs = NETWORK_TIMEOUT_MS): Promise<NetResult> {
        const scoped = scopedRemote(env)
        for (const arg of args) {
            if (!/^https?:\/\//i.test(arg)) continue
            if (scoped && arg !== scoped) {
                throw new GithubError(400, 'The Git remote does not match the host this token is for, so the token was not sent.')
            }
            const endpoint = endpointForUrl(arg)
            await this.pinDestination(arg, endpoint)
        }
        if (this.deps.onGit) this.deps.onGit(args, env)
        if (this.deps.command) {
            const result = await this.deps.command(args, env, timeoutMs)
            if (this.deps.afterGit) await this.deps.afterGit(args, result)
            return result
        }
        const cwd = this.deps.store().dir
        const result = await new Promise<NetResult>((resolve) => {
            execFile(
                'git',
                ['-c', 'core.autocrlf=false', '-c', 'credential.helper=', '-c', 'protocol.ext.allow=never', ...args],
                { cwd, env: gitEnv(cwd, env), timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 },
                (error, stdout, stderr) => {
                    const timedOut = Boolean(error && ((error as any).killed || (error as any).signal === 'SIGKILL'))
                    resolve({
                        ok: !error,
                        stdout: String(stdout || ''),
                        stderr: String(stderr || (error && !timedOut ? error.message : '')),
                        timedOut
                    })
                }
            )
        })
        if (this.deps.afterGit) await this.deps.afterGit(args, result)
        return result
    }

    private async refSha(ref: string): Promise<string | null> {
        try {
            const out = await runGit(this.deps.store().dir, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])
            return out.stdout.trim() || null
        } catch {
            return null
        }
    }

    // Another environment's versions, for the review page. A temporary ref, never incoming: installing
    // it there would offer that environment for promote. The caller reads the ref, then releasePeek drops it.
    async peekBranch(branch: string): Promise<{ ok: true; ref: string; sha: string } | { ok: false; reason: 'missing' | 'unread' }> {
        if (
            !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(branch) ||
            branch.includes('..') ||
            branch.endsWith('.') ||
            branch.endsWith('.lock')
        ) {
            return { ok: false, reason: 'unread' }
        }
        let config: ActiveConfig | null
        try {
            config = await this.config()
        } catch {
            return { ok: false, reason: 'unread' }
        }
        if (!config) return { ok: false, reason: 'unread' }
        const ref = `refs/versions/peek-${randomBytes(4).toString('hex')}`
        const dir = this.deps.store().dir
        const fetched = await this.git(
            ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', config.url, `refs/heads/${branch}:${ref}`],
            authEnv(config.url, config.token)
        )
        if (!fetched.ok) {
            await runGit(dir, ['update-ref', '-d', ref]).catch(() => undefined)
            const failure = classifyReadFailure(`${fetched.stderr}\n${fetched.stdout}`, config.repo, fetched.timedOut)
            return { ok: false, reason: failure.kind === 'empty' ? 'missing' : 'unread' }
        }
        const sha = await this.refSha(ref)
        if (!sha) {
            await runGit(dir, ['update-ref', '-d', ref]).catch(() => undefined)
            return { ok: false, reason: 'unread' }
        }
        return { ok: true, ref, sha }
    }

    async releasePeek(ref: string): Promise<void> {
        if (!/^refs\/versions\/peek-[a-f0-9]{8}$/.test(ref)) return
        await runGit(this.deps.store().dir, ['update-ref', '-d', ref]).catch(() => undefined)
    }

    private async isAncestor(sha: string, of: string): Promise<boolean> {
        try {
            await runGit(this.deps.store().dir, ['merge-base', '--is-ancestor', sha, of])
            return true
        } catch {
            return false
        }
    }

    private async waitingCount(): Promise<number | null> {
        const head = await this.refSha('refs/heads/main')
        if (!head) return 0
        const base = await this.refSha(PUSHED_REF)
        try {
            const out = await runGit(this.deps.store().dir, ['rev-list', '--count', base ? `${base}..${head}` : head])
            return Number(out.stdout.trim()) || 0
        } catch {
            return null
        }
    }

    async status(): Promise<GithubStatus> {
        const blank: GithubStatus = {
            enabled: this.deps.enabled(),
            connected: false,
            credential: null,
            repo: null,
            url: null,
            state: 'not-connected',
            message: 'Not connected. History stays on this server.',
            code: null,
            waiting: null,
            lastCopiedAt: null,
            lastCopiedVersion: null,
            nextTryAt: null,
            connectedAt: null,
            environment: null,
            environments: legacyEnvironments(),
            promotes: false,
            role: 'copy',
            lastCheckedAt: null,
            incomingVersion: null,
            host: null
        }
        if (!blank.enabled) {
            return { ...blank, state: 'off', message: 'Version history is off on this server, so there is nothing to copy.' }
        }
        const plan = this.plan()
        blank.branch = plan.publishBranch || plan.sourceBranch
        const saved = this.readEnvironment()
        blank.environment = saved.environment
        blank.environments = saved.invalid ? [] : saved.environments
        blank.promotes = plan.reads
        blank.role = plan.reads && !plan.copies ? 'read' : 'copy'
        if (saved.invalid) {
            // The repository file is still there. The card needs connected so Disconnect stays available.
            const link = this.savedConnection()
            return {
                ...blank,
                ...link,
                state: 'stopped',
                promotes: false,
                waiting: null,
                role: 'copy',
                message: LIST_UNREADABLE,
                code: 'LIST_UNREADABLE'
            }
        }
        if (!plan.reads && !plan.copies) {
            // A named list with no environment chosen does not copy and does not read. Do not count local versions as waiting.
            const link = this.savedConnection()
            return {
                ...blank,
                ...link,
                state: 'stopped',
                promotes: false,
                waiting: null,
                role: 'copy',
                message: PICK_ENVIRONMENT
            }
        }
        if (blank.role === 'read') {
            blank.message =
                this.fromLabel() === 'Dev'
                    ? 'Not connected. Connect the repository Dev copies to, to see its new versions here.'
                    : `Not connected. Connect the repository ${this.fromLabel()} copies to, to see its new versions here.`
        }
        let config: ActiveConfig | null
        try {
            config = await this.config()
        } catch (error) {
            let saved: SavedConfig | null = null
            try {
                saved = this.readSaved()
            } catch {
                saved = null
            }
            return {
                ...blank,
                connected: Boolean(saved),
                repo: saved ? saved.repo : null,
                host: saved ? this.savedEndpoint(saved).host : null,
                credential: saved ? { id: saved.credential.id, name: saved.credential.name } : null,
                state: 'stopped',
                message: (error as Error).message,
                code: statusCode((error as Error).message)
            }
        }
        if (!config) return blank
        if (!this.known) {
            this.known = true
            this.schedule(0)
        }
        if (blank.role === 'read') return this.readStatus(blank, config)
        const waiting = await this.waitingCount()
        let state = this.state
        let message = this.message
        if (state === 'up-to-date' && waiting) state = 'waiting'
        if (state === 'waiting' && waiting === 0 && !this.running) state = 'up-to-date'
        if (state === 'up-to-date') message = 'Up to date. Every version on this server is on GitHub.'
        if (state === 'waiting')
            message = waiting === 1 ? '1 version is waiting to be copied.' : `${waiting ?? 'New'} versions are waiting to be copied.`
        if (state === 'copying') message = 'Copying to GitHub now.'
        return {
            ...blank,
            connected: true,
            credential: { id: config.credential.id, name: config.credential.name },
            repo: config.repo,
            host: config.endpoint.host,
            url: /^https:\/\//.test(config.url)
                ? config.url.replace(/\.git$/, '')
                : testRoot() && !config.repo.startsWith('file://')
                ? `https://github.com/${config.repo}`
                : null,
            state,
            message,
            code: statusCode(message),
            ...(state === 'stopped' && this.copyHold && this.recovery ? { recovery: this.recovery } : {}),
            waiting,
            lastCopiedAt: this.lastCopiedAt,
            lastCopiedVersion: this.lastCopiedVersion,
            nextTryAt: this.nextTryAt && state === 'retrying' ? new Date(this.nextTryAt).toISOString() : null,
            connectedAt: config.connectedAt,
            lastCheckedAt: plan.reads ? this.lastCheckedAt : null,
            incomingVersion: plan.reads ? (await this.refSha(INCOMING_REF))?.slice(0, 7) || null : null
        }
    }

    // The last environment: what the card shows. It never counts versions waiting to be copied.
    private async readStatus(blank: GithubStatus, config: ActiveConfig): Promise<GithubStatus> {
        const incoming = await this.refSha(INCOMING_REF)
        const fromDev = this.fromLabel() === 'Dev'
        let state = this.state
        let message = this.message
        if (state === 'up-to-date')
            message = incoming
                ? fromDev
                    ? 'Looks for new versions from Dev every few minutes. Nothing on this server is copied to GitHub.'
                    : `Looks for new versions from ${this.fromLabel()} every few minutes. Nothing on this server is copied to GitHub.`
                : fromDev
                ? 'Nothing from Dev yet. Cuttlely looks again every few minutes.'
                : `Nothing from ${this.fromLabel()} yet. Cuttlely looks again every few minutes.`
        if (state === 'waiting')
            message = fromDev ? 'Looking for new versions from Dev soon.' : `Looking for new versions from ${this.fromLabel()} soon.`
        if (state === 'copying') {
            state = 'waiting'
            message = fromDev ? 'Looking for new versions from Dev now.' : `Looking for new versions from ${this.fromLabel()} now.`
        }
        return {
            ...blank,
            connected: true,
            credential: { id: config.credential.id, name: config.credential.name },
            repo: config.repo,
            host: config.endpoint.host,
            url: /^https:\/\//.test(config.url)
                ? config.url.replace(/\.git$/, '')
                : testRoot() && !config.repo.startsWith('file://')
                ? `https://github.com/${config.repo}`
                : null,
            state,
            message,
            code: statusCode(message),
            nextTryAt: this.nextTryAt && state === 'retrying' ? new Date(this.nextTryAt).toISOString() : null,
            connectedAt: config.connectedAt,
            lastCheckedAt: this.lastCheckedAt,
            incomingVersion: incoming ? incoming.slice(0, 7) : null
        }
    }

    // The last environment only reads. The first, and a server with no label on the Dev/Prod pair, only copies.
    private readOnly(): boolean {
        const plan = this.plan()
        return plan.reads && !plan.copies
    }

    private rolePath(): string {
        return path.join(this.deps.store().dir, '.git', ROLE_FILE)
    }

    private readEnvironment(): EnvironmentConfig {
        try {
            if (!fs.existsSync(this.rolePath())) return { environment: null, environments: legacyEnvironments(), invalid: false }
            return parseEnvironmentFile(JSON.parse(fs.readFileSync(this.rolePath(), 'utf8')))
        } catch {
            // A missing file is the unlabeled server. A file that cannot be read must not fall back to Dev and Prod:
            // that would publish a Staging or Prod server's history where Dev publishes.
            return { environment: null, environments: [], invalid: true }
        }
    }

    private plan(): SyncPlan {
        return this.capturedPlan()
    }

    // One read of the environment file for a sync pass. Callers must not read it again to choose a branch.
    private capturedPlan(branch?: string): ActivePlan {
        const saved = this.readEnvironment()
        if (saved.invalid) {
            return {
                reads: false,
                copies: false,
                sourceBranch: null,
                publishBranch: null,
                invalid: true,
                environments: [],
                environment: null,
                verifiedSource: null
            }
        }
        const plan = syncPlan(saved.environments, saved.environment)
        // The standard pair shares a selected branch. Named chains retain their explicit mappings.
        let selected = branch
        if (selected === undefined) {
            try {
                selected = this.readSaved()?.branch
            } catch {
                /* config() reports an unreadable connection before network use */
            }
        }
        if (selected && isLegacyChain(saved.environments)) {
            if (plan.reads) plan.sourceBranch = selected
            if (plan.copies) plan.publishBranch = selected
        }
        return {
            ...plan,
            invalid: false,
            environments: saved.environments,
            environment: saved.environment,
            verifiedSource: null
        }
    }

    private savedConnection(): {
        connected: boolean
        repo: string | null
        host: string | null
        credential: { id: string; name: string } | null
    } {
        try {
            const saved = this.readSaved()
            if (!saved) return { connected: false, repo: null, host: null, credential: null }
            return {
                connected: true,
                repo: saved.repo,
                host: this.savedEndpoint(saved).host,
                credential: { id: saved.credential.id, name: saved.credential.name }
            }
        } catch {
            return { connected: true, repo: null, host: null, credential: null }
        }
    }

    // The previous environment, as the screen names it. "Dev" for the saved pair.
    private fromLabel(): string {
        const saved = this.readEnvironment()
        const index = saved.environments.findIndex((item) => item.server === saved.environment)
        const previous = index > 0 ? saved.environments[index - 1] : null
        if (!previous || previous.name.toLowerCase() === 'dev') return 'Dev'
        if (previous.name.toLowerCase() === 'prod') return 'Prod'
        return previous.name
    }

    environments(): NamedEnvironment[] {
        const saved = this.readEnvironment()
        return saved.invalid ? [] : saved.environments
    }

    environment(): string | null {
        return this.readEnvironment().environment
    }

    // Names this server, or saves the ordered list. A Dev or Prod label with no list stays the old file.
    async setEnvironment(value: unknown, environmentsInput?: unknown): Promise<GithubStatus> {
        if (!this.deps.enabled()) throw new GithubError(409, 'Version history is off on this server.')
        return this.withStorage(() => this.withEnvironmentLock(() => this.setEnvironmentBody(value, environmentsInput)))
    }

    private async setEnvironmentBody(value: unknown, environmentsInput?: unknown): Promise<GithubStatus> {
        const current = this.readEnvironment()
        // An environment-only save cannot invent the Dev and Prod pair when the file does not parse.
        // That would delete a named list and rewrite the fingerprint on versions already copied.
        if (current.invalid && environmentsInput === undefined) throw new GithubError(409, LIST_UNREADABLE)
        let nextChain = current.invalid ? legacyEnvironments() : current.environments
        let nextEnv: string | null
        if (environmentsInput !== undefined) {
            const parsed = parseEnvironmentsAllowingLegacy(environmentsInput)
            if (!parsed.ok) throw new GithubError(400, parsed.error)
            nextChain = parsed.environments
        }
        if (value === null || value === '') nextEnv = null
        else if (typeof value === 'string' && nextChain.some((item) => item.server === value)) nextEnv = value
        else {
            throw new GithubError(400, isLegacyChain(nextChain) ? 'Pick Dev or Prod.' : 'Pick an environment from the list.')
        }
        const before = current.invalid ? { reads: false, copies: false, sourceBranch: null, publishBranch: null } : this.capturedPlan()
        const after = syncPlan(nextChain, nextEnv)
        let connectionBranch: string | undefined
        try {
            connectionBranch = this.readSaved()?.branch
        } catch {
            /* Keep the disconnect guard below. */
        }
        if (connectionBranch && isLegacyChain(nextChain)) {
            if (after.reads) after.sourceBranch = connectionBranch
            if (after.copies) after.publishBranch = connectionBranch
        }
        let connected = false
        try {
            connected = Boolean(this.readSaved())
        } catch {
            connected = true
        }
        const changed =
            before.reads !== after.reads ||
            before.copies !== after.copies ||
            before.sourceBranch !== after.sourceBranch ||
            before.publishBranch !== after.publishBranch
        // An unreadable file is not a real plan. Saving the list again is how the operator fixes it.
        if (connected && !current.invalid && changed) {
            throw new GithubError(409, 'Disconnect GitHub before changing what this server reads or copies.')
        }
        // The saved pair is stored as one environment field. That write must not replace a named list that still parses
        // when the read and copy plan stays the same: the disconnect check above does not see that save.
        if (
            !current.invalid &&
            environmentsInput !== undefined &&
            isLegacyChain(nextChain) &&
            !isLegacyChain(current.environments) &&
            !changed
        ) {
            throw new GithubError(409, LIST_STILL_VALID)
        }
        const beforeFingerprint = current.invalid ? null : environmentListFingerprint(current.environments)
        const afterFingerprint = environmentListFingerprint(nextChain)
        const fingerprintChanged = beforeFingerprint !== afterFingerprint
        await this.deps.store().ensure()
        const file = this.rolePath()
        if (isLegacyChain(nextChain)) {
            if (nextEnv) fs.writeFileSync(file, JSON.stringify({ environment: nextEnv }) + '\n')
            else fs.rmSync(file, { force: true })
        } else {
            const body: { environment?: string; environments: NamedEnvironment[] } = { environments: nextChain }
            if (nextEnv) body.environment = nextEnv
            fs.writeFileSync(file, JSON.stringify(body) + '\n')
        }
        const sourceChanged = before.sourceBranch !== after.sourceBranch
        // Versions read from the previous source must not stay promotable after the list is repaired or the source changes.
        if (current.invalid || sourceChanged) {
            await runGit(this.deps.store().dir, ['update-ref', '-d', INCOMING_REF]).catch(() => undefined)
            if (current.invalid || this.message === LIST_UNREADABLE) {
                this.state = 'waiting'
                this.message = ''
                this.nextTryAt = null
                this.copyHold = null
            }
        }
        if (fingerprintChanged) {
            this.notedHead = null
            this.notedFingerprint = null
        }
        if (connected && (current.invalid || sourceChanged || fingerprintChanged)) await this.sync()
        return this.status()
    }

    private async api(
        token: string,
        method: 'GET' | 'POST',
        route: string,
        endpoint: GithubEndpoint,
        body?: unknown
    ): Promise<{ status: number; data: any }> {
        const path = safeApiRoute(route)
        const headers: Record<string, string> = {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'cuttlely',
            ...(body ? { 'Content-Type': 'application/json' } : {})
        }
        const payload = body ? JSON.stringify(body) : undefined
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS)
        try {
            // github.com never uses the owner-typed host. A custom host is a separate URL built from
            // encoded labels, and its connection is pinned to the address that passed the outbound check.
            const res =
                endpoint.kind === 'github.com'
                    ? await this.githubApiFetch(`${apiBase()}${path}`, method, headers, payload, controller.signal)
                    : await this.enterpriseApiFetch(endpoint, path, method, headers, payload, controller.signal)
            if (res.status >= 300 && res.status < 400) {
                throw new GithubError(400, 'GitHub asked to redirect this token, so Cuttlely stopped. Nothing was sent to another host.')
            }
            let data: any = null
            try {
                data = await res.json()
            } catch {
                data = null
            }
            return { status: res.status, data }
        } catch (error) {
            if (error instanceof GithubError) throw error
            throw new GithubError(400, this.reachMessage(endpoint))
        } finally {
            clearTimeout(timer)
        }
    }

    // The public API. `url` is https://api.github.com plus one of our routes, or the test stand-in for that base.
    private async githubApiFetch(
        url: string,
        method: 'GET' | 'POST',
        headers: Record<string, string>,
        payload: string | undefined,
        signal: AbortSignal
    ): Promise<{ status: number; json: () => Promise<unknown> }> {
        const init = { method, headers, body: payload, signal, redirect: 'manual' as const }
        return this.deps.fetch ? this.deps.fetch(url, init) : fetch(url, init)
    }

    // A GitHub Enterprise API. The URL's host is the encoded name, and the socket is the checked address.
    private async enterpriseApiFetch(
        endpoint: GithubEndpoint,
        route: string,
        method: 'GET' | 'POST',
        headers: Record<string, string>,
        payload: string | undefined,
        signal: AbortSignal
    ): Promise<{ status: number; json: () => Promise<unknown> }> {
        const target = enterpriseApiRequest(endpoint, route)
        if (!endpointAllows(target.url, endpoint)) {
            throw new GithubError(400, `That address is not on ${endpoint.host}, so the token was not sent.`)
        }
        const pin = await resolveGithubHost(target.hostname, this.deps.lookup)
        if (this.deps.fetch) {
            return this.deps.fetch(target.url, { method, headers, body: payload, signal, redirect: 'manual' })
        }
        return pinnedRequest(target.hostname, target.port, target.path, pin, { method, headers, body: payload }, API_TIMEOUT_MS)
    }

    // The repositories this token can write to, most recently changed first. Nothing is saved.
    async listRepos(input: { token?: string; credentialId?: string; host?: string }, workspaceId?: string): Promise<GithubRepoList> {
        const endpoint = githubEndpoint(input?.host ?? '')
        const { token } = await this.tokenFrom(input, workspaceId, endpoint)
        const reading = this.readOnly()
        const user = await this.api(token, 'GET', '/user', endpoint)
        if (user.status === 401 || user.status === 403)
            throw new GithubError(400, 'GitHub did not accept this token. Check it and paste it again.')
        if (user.status !== 200 || typeof user.data?.login !== 'string')
            throw new GithubError(400, 'GitHub did not answer. Try again in a moment.')
        // Every page, up to REPO_PAGES of 100, so an older repository is in the list too.
        const items: any[] = []
        for (let page = 1; page <= REPO_PAGES; page++) {
            const list = await this.api(
                token,
                'GET',
                `/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`,
                endpoint
            )
            if (list.status !== 200 || !Array.isArray(list.data))
                throw new GithubError(400, 'GitHub did not list the repositories for this token.')
            items.push(...list.data)
            if (list.data.length < 100) break
        }
        const repos: GithubRepoChoice[] = items
            // Prod only reads, so a repository the token can only read is fine there.
            .filter((item: any) => typeof item?.full_name === 'string' && (reading || item?.permissions?.push !== false) && !item?.archived)
            .map((item: any) => ({
                repo: String(item.full_name),
                private: Boolean(item.private),
                empty: Number(item.size) === 0,
                pushedAt: typeof item.pushed_at === 'string' ? item.pushed_at : null
            }))
        return { account: String(user.data.login), repos }
    }

    // Uses the same credential, host pin and redirect policy as repository listing.
    async listBranches(input: { repo?: string; token?: string; credentialId?: string; host?: string }, workspaceId?: string) {
        const endpoint = githubEndpoint(input?.host ?? '')
        const { repo } = parseRepo(String(input?.repo ?? ''), endpoint)
        const { token } = await this.tokenFrom(input, workspaceId, endpoint)
        const metadata = await this.api(token, 'GET', `/repos/${repo}`, endpoint)
        if (metadata.status !== 200) throw new GithubError(400, 'Could not read this repository. Check the token access and try again.')
        const defaultBranch = validGithubBranch(metadata.data?.default_branch) ? metadata.data.default_branch : 'main'
        const branches: { name: string; protected: boolean }[] = []
        for (let page = 1; page <= REPO_PAGES; page++) {
            const list = await this.api(token, 'GET', `/repos/${repo}/branches?per_page=100&page=${page}`, endpoint)
            if (list.status !== 200 || !Array.isArray(list.data)) throw new GithubError(400, 'GitHub did not list the branches. Try again.')
            for (const item of list.data) {
                if (validGithubBranch(item?.name)) branches.push({ name: item.name, protected: Boolean(item.protected) })
            }
            if (list.data.length < 100) return { defaultBranch, branches }
        }
        throw new GithubError(400, 'This repository has too many branches to list. Use a repository with fewer than 1,000 branches.')
    }

    // Makes a new private, empty repository for this history. Then connect it.
    async createRepo(
        input: { token?: string; credentialId?: string; name?: string; host?: string },
        workspaceId?: string
    ): Promise<GithubRepoChoice> {
        // A server that reads uses the repository the previous environment already uses. A new one has nothing to read.
        if (this.plan().reads) {
            throw new GithubError(
                409,
                `Pick the repository your ${this.fromLabel()} server copies to. A new one has nothing for this server to read.`
            )
        }
        const endpoint = githubEndpoint(input?.host ?? '')
        const { token } = await this.tokenFrom(input, workspaceId, endpoint)
        const name = String(input?.name ?? '').trim()
        if (!NAME.test(name) || name === '.' || name === '..') {
            throw new GithubError(400, 'Use letters, numbers, dots, dashes or underscores for the name, for example cuttlely-flows.')
        }
        const res = await this.api(token, 'POST', '/user/repos', endpoint, {
            name,
            private: true,
            auto_init: false,
            description: 'Flow version history from Cuttlely'
        })
        if (res.status === 201 && typeof res.data?.full_name === 'string') {
            return { repo: res.data.full_name, private: Boolean(res.data.private), empty: true, pushedAt: null }
        }
        if (res.status === 422)
            throw new GithubError(409, `You already have a repository named ${name}. Pick it from the list, or choose another name.`)
        if (res.status === 401) throw new GithubError(400, 'GitHub did not accept this token. Check it and paste it again.')
        if (res.status === 403 || res.status === 404) {
            throw new GithubError(
                400,
                'This token cannot create repositories. Create a private repository on GitHub, give the token access to it, then pick it here.'
            )
        }
        throw new GithubError(400, 'GitHub did not create the repository. Try again in a moment.')
    }

    // One lock for connect and setEnvironment. The next caller waits until this body, including the connect-time copy, finishes.
    private withStorage<T>(work: () => Promise<T>): Promise<T> {
        return this.deps.withStorage ? this.deps.withStorage(work) : work()
    }

    private async withEnvironmentLock<T>(body: () => Promise<T>): Promise<T> {
        const previous = this.envGate
        let release: () => void = () => undefined
        this.envGate = new Promise<void>((resolve) => {
            release = resolve
        })
        await previous
        try {
            return await body()
        } finally {
            release()
        }
    }

    private sameConnectPlan(left: ActivePlan, right: ActivePlan): boolean {
        return (
            left.invalid === right.invalid &&
            left.environment === right.environment &&
            left.reads === right.reads &&
            left.copies === right.copies &&
            left.sourceBranch === right.sourceBranch &&
            left.publishBranch === right.publishBranch &&
            environmentListFingerprint(left.environments) === environmentListFingerprint(right.environments)
        )
    }

    private listedSha(refs: string[], mark: string): string {
        return (refs.find((line) => line.endsWith(` ${mark}`) || line.endsWith(`\t${mark}`)) || '').split(/\s/)[0] || ''
    }

    private copyScope(repo: string, url: string, branch: string): string {
        const fileRemote = url.toLowerCase().startsWith('file://')
        const scopedRepo = fileRemote ? repo : repo.toLowerCase()
        const scopedUrl = fileRemote ? url : url.toLowerCase()
        return createHash('sha256')
            .update(JSON.stringify([scopedRepo, scopedUrl, branch]))
            .digest('hex')
    }

    private latestCopyRef(repo: string, url: string, branch: string): string {
        return `${LATEST_COPY_REF_PREFIX}/${this.copyScope(repo, url, branch)}`
    }

    private ownedPathRef(repo: string, url: string, branch: string): string {
        return `${OWNED_PATH_REF_PREFIX}/${this.copyScope(repo, url, branch)}`
    }

    private pendingCopyRef(repo: string, url: string, branch: string): string {
        return `${PENDING_COPY_REF_PREFIX}/${this.copyScope(repo, url, branch)}`
    }

    private async latestCopy(repo: string, url: string, branch: string): Promise<string | null> {
        return this.refSha(this.latestCopyRef(repo, url, branch))
    }

    private async objectSha(ref: string): Promise<string | null> {
        try {
            const out = await runGit(this.deps.store().dir, ['rev-parse', '--verify', '-q', ref])
            return out.stdout.trim() || null
        } catch {
            return null
        }
    }

    private async readOwnedPaths(repo: string, url: string, branch: string, latest: string): Promise<Set<string> | null> {
        const object = await this.objectSha(this.ownedPathRef(repo, url, branch))
        if (!object) return null
        try {
            const raw = (await runGit(this.deps.store().dir, ['cat-file', 'blob', object])).stdout
            const parsed = JSON.parse(raw) as Partial<OwnedPathRecord>
            if (parsed.version !== 1 || parsed.latest !== latest || !Array.isArray(parsed.paths)) return null
            const paths = new Set<string>()
            const folded = new Set<string>()
            for (const file of parsed.paths) {
                if (typeof file !== 'string' || !file || file.includes('\0')) return null
                const key = file.toLowerCase()
                if (folded.has(key)) return null
                folded.add(key)
                paths.add(file)
            }
            return paths
        } catch {
            return null
        }
    }

    private async inferredOwnedPaths(sha: string): Promise<Set<string>> {
        const trees = new Map<string, IndexedTree>()
        const marker = await this.graftMarker(sha)
        const activeGraft = marker ? await this.refSha(GRAFT_REF) : null
        if (marker && activeGraft === sha) {
            try {
                const parent = await this.refSha(`${sha}^`)
                if (!parent) return new Set()
                const before = await this.indexedTree(parent, trees)
                const after = await this.indexedTree(sha, trees)
                const owned = new Set<string>()
                for (const [file, entry] of after.files) {
                    if (this.keptName(file)) continue
                    const priorName = before.folded.get(file.toLowerCase())
                    const previous = priorName ? before.files.get(priorName) : undefined
                    if (priorName !== file || !previous || !sameTreeEntry(previous, entry)) owned.add(file)
                }
                return owned
            } catch {
                return new Set()
            }
        }
        try {
            const head = await this.refSha('refs/heads/main')
            if (!head || !(await this.isAncestor(sha, head)) || !(await this.isRealVersionCommit(sha))) return new Set()
            const tree = await this.indexedTree(sha, trees)
            return new Set(tree.files.keys())
        } catch {
            return new Set()
        }
    }

    private async ownedPaths(repo: string, url: string, branch: string): Promise<Set<string>> {
        const latest = await this.latestCopy(repo, url, branch)
        if (!latest) return new Set()
        return (await this.readOwnedPaths(repo, url, branch, latest)) ?? this.inferredOwnedPaths(latest)
    }

    private validRecordedPaths(paths: unknown): Set<string> | null {
        if (!Array.isArray(paths)) return null
        const result = new Set<string>()
        const folded = new Set<string>()
        for (const file of paths) {
            if (typeof file !== 'string' || !file || file.includes('\0')) return null
            const key = file.toLowerCase()
            if (folded.has(key)) return null
            folded.add(key)
            result.add(file)
        }
        return result
    }

    private async pendingCopy(repo: string, url: string, branch: string): Promise<(PendingCopyRecord & { owned: Set<string> }) | null> {
        const object = await this.objectSha(this.pendingCopyRef(repo, url, branch))
        if (!object) return null
        try {
            const parsed = JSON.parse(
                (await runGit(this.deps.store().dir, ['cat-file', 'blob', object])).stdout
            ) as Partial<PendingCopyRecord>
            const owned = this.validRecordedPaths(parsed.paths)
            const latest = typeof parsed.latest === 'string' ? parsed.latest : ''
            const base = parsed.base === null || typeof parsed.base === 'string' ? parsed.base : undefined
            if (
                parsed.version !== 1 ||
                !/^[0-9a-f]{40}$/.test(latest) ||
                base === undefined ||
                (base !== null && !/^[0-9a-f]{40}$/.test(base)) ||
                !owned
            )
                return null
            return { version: 1, base, latest, paths: [...owned], owned }
        } catch {
            return null
        }
    }

    private async rememberPendingCopy(
        repo: string,
        url: string,
        branch: string,
        base: string | null,
        latest: string,
        owned: Set<string>
    ): Promise<void> {
        const body = `${JSON.stringify({ version: 1, base, latest, paths: [...owned].sort() } satisfies PendingCopyRecord)}\n`
        const object = (await this.gitStdin(['hash-object', '-t', 'blob', '-w', '--stdin'], body)).trim()
        await runGit(this.deps.store().dir, ['update-ref', this.pendingCopyRef(repo, url, branch), object])
    }

    private async clearPendingCopy(repo: string, url: string, branch: string): Promise<void> {
        await runGit(this.deps.store().dir, ['update-ref', '-d', this.pendingCopyRef(repo, url, branch)]).catch(() => undefined)
    }

    // Advance an accepted tip without changing ownership for ordinary repository-side commits. A prepared
    // landed copy supplies its complete intended set; otherwise only this server's graft commits change it.
    private async ownershipAtAcceptedTip(repo: string, url: string, branch: string, tip: string): Promise<Set<string>> {
        let start = await this.latestCopy(repo, url, branch)
        let owned = start ? await this.ownedPaths(repo, url, branch) : new Set<string>()
        const pending = await this.pendingCopy(repo, url, branch)
        if (pending && (await this.isAncestor(pending.latest, tip)) && (!start || (await this.isAncestor(start, pending.latest)))) {
            start = pending.latest
            owned = pending.owned
        }
        if (!start || start === tip || !(await this.isAncestor(start, tip))) return owned
        let listed = ''
        try {
            listed = (await runGit(this.deps.store().dir, ['rev-list', '--first-parent', '--reverse', `${start}..${tip}`])).stdout
        } catch {
            return owned
        }
        const trees = new Map<string, IndexedTree>()
        let before = start
        for (const sha of listed.split('\n').filter(Boolean)) {
            if (await this.graftMarker(sha)) owned = await this.ownedAfterTreeChange(owned, before, sha, trees)
            before = sha
        }
        return owned
    }

    private async scopeProvesDirectTip(repo: string, url: string, branch: string, tip: string): Promise<boolean> {
        const latest = await this.latestCopy(repo, url, branch)
        if (latest && (await this.isAncestor(tip, latest))) return true
        const pending = await this.pendingCopy(repo, url, branch)
        return Boolean(pending && (await this.isAncestor(pending.latest, tip)))
    }

    private async rememberLatestCopy(
        repo: string,
        url: string,
        branch: string,
        sha: string,
        owned?: Set<string>,
        preserveOwned = false
    ): Promise<string> {
        const ref = this.latestCopyRef(repo, url, branch)
        const ownedRef = this.ownedPathRef(repo, url, branch)
        const zero = '0'.repeat(40)
        let lastError: unknown = null
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const current = await this.refSha(ref)
            if (current && !(await this.isAncestor(current, sha))) return current
            const currentOwnedObject = await this.objectSha(ownedRef)
            const recorded = current ? await this.readOwnedPaths(repo, url, branch, current) : null
            const nextOwned = preserveOwned
                ? recorded ?? new Set<string>()
                : owned ?? (current === sha && recorded ? recorded : await this.inferredOwnedPaths(sha))
            const paths = [...nextOwned].sort()
            const body = `${JSON.stringify({ version: 1, latest: sha, paths } satisfies OwnedPathRecord)}\n`
            const ownedObject = (await this.gitStdin(['hash-object', '-t', 'blob', '-w', '--stdin'], body)).trim()
            if (current === sha && currentOwnedObject === ownedObject) return current
            try {
                await this.gitStdin(
                    ['update-ref', '--stdin'],
                    `start\nupdate ${ref} ${sha} ${current || zero}\nupdate ${ownedRef} ${ownedObject} ${
                        currentOwnedObject || zero
                    }\nprepare\ncommit\n`
                )
                return sha
            } catch (error) {
                lastError = error
                // Another completion may have advanced this scope. Read both records and compare again.
            }
        }
        throw lastError
    }

    private async activeCopyCandidate(): Promise<string | null> {
        const graft = await this.refSha(GRAFT_REF)
        if (graft) {
            try {
                const marker = await this.graftMarker(graft)
                if (marker && (await this.isRealVersionCommit(marker.base))) return graft
            } catch {
                // An incomplete active graft is not migration evidence.
            }
        }
        const pushed = await this.refSha(PUSHED_REF)
        if (pushed) {
            try {
                if (await this.isRealVersionCommit(pushed)) return pushed
            } catch {
                // An incomplete active direct copy is not migration evidence.
            }
        }
        return null
    }

    private async backfillLatestCopy(repo: string, url: string, branch: string | null): Promise<void> {
        if (!branch) return
        const candidate = await this.activeCopyCandidate()
        if (candidate) await this.rememberLatestCopy(repo, url, branch, candidate)
    }

    private async backfillActiveLatestCopy(plan: ActivePlan): Promise<void> {
        if (!plan.publishBranch) return
        const saved = this.readSaved()
        if (!saved) return
        const endpoint = this.savedEndpoint(saved)
        const parsed = parseRepo(saved.repo, endpoint)
        if (saved.remote && saved.remote !== parsed.url) return
        await this.backfillLatestCopy(parsed.repo, parsed.url, plan.publishBranch)
    }

    private async remoteDescendsLatestCopy(repo: string, url: string, branch: string, tip: string): Promise<boolean> {
        const latest = await this.latestCopy(repo, url, branch)
        return !latest || (Boolean(tip) && this.isAncestor(latest, tip))
    }

    // The branch and notes checks for the list on disk. Nothing is written. A later environment must have this
    // server's list recorded on the previous environment's tip from the listing. A copying server may connect
    // a branch that already has files: the copy adds version files on top without replacing a different path.
    private async acceptConnection(
        plan: ActivePlan,
        refs: string[],
        repo: string,
        url: string,
        token: string
    ): Promise<{ plan: ActivePlan; pushed: string | null; graft: string | null; latest: string | null }> {
        if (plan.invalid) throw new GithubError(409, LIST_UNREADABLE)
        if (!plan.reads && !plan.copies) throw new GithubError(409, PICK_ENVIRONMENT)
        const reading = plan.reads && !plan.copies
        let pushed: string | null = null
        let graft: string | null = null
        let latest: string | null = null
        let verifiedSource: string | null = null
        if (reading && isLegacyChain(plan.environments)) {
            // Prod reads what Dev copied. An empty repository is fine: Dev has not copied anything yet.
            // A repository that already has history is fine only when that history includes Dev's versions.
            const source = plan.sourceBranch || 'main'
            const remoteSource = this.listedSha(refs, `refs/heads/${source}`)
            if (!remoteSource && refs.length) throw new GithubError(409, this.noDevVersions(repo))
            if (remoteSource && !(await this.remoteHasCuttlelyCommits(url, token, source, repo))) {
                throw new GithubError(409, this.noDevVersions(repo))
            }
        } else if (plan.reads && plan.sourceBranch) {
            verifiedSource = await this.requireSourceNote(plan, refs, repo, url, token)
        }
        const branch = plan.publishBranch
        const remotePublish = branch ? this.listedSha(refs, `refs/heads/${branch}`) : ''
        if (branch && !reading && (await this.latestCopy(repo, url, branch))) {
            if (!remotePublish) throw new GithubError(409, this.notOurHistory(repo))
            await this.fetchBranch(url, token, branch, ADOPT_REF, repo)
            try {
                const tip = await this.refSha(ADOPT_REF)
                if (tip !== remotePublish) {
                    throw new GithubError(409, `GitHub changed ${repo} while Cuttlely was checking it. Nothing was saved. Try again.`)
                }
                if (!(await this.remoteDescendsLatestCopy(repo, url, branch, tip || ''))) {
                    throw new GithubError(409, this.notOurHistory(repo))
                }
            } finally {
                await runGit(this.deps.store().dir, ['update-ref', '-d', ADOPT_REF]).catch(() => undefined)
            }
        }
        if (branch && remotePublish && !reading) {
            const head = await this.refSha('refs/heads/main')
            if (
                head &&
                (await this.isAncestor(remotePublish, head)) &&
                (await this.scopeProvesDirectTip(repo, url, branch, remotePublish))
            ) {
                pushed = remotePublish
                latest = remotePublish
            } else {
                const adopted = await this.adoptExisting(remotePublish, branch, repo, url, token)
                pushed = adopted.pushed
                graft = adopted.graft
                latest = adopted.latest
            }
        }
        return { plan: { ...plan, verifiedSource }, pushed, graft, latest }
    }

    private noDevVersions(repo: string): string {
        return `${repo} has other content and no versions from a Dev server. Connect the repository your Dev server copies to.`
    }

    private overwriteMessage(repo: string, clash: PathClash, saved: boolean, reviewOffered = false): string {
        if (clash.kind === 'missing') {
            return `${repo} no longer has ${
                clash.file
            } at the path this server copied. Cuttlely never overwrites GitHub. Restore it at that path on GitHub, or connect a different repository. ${
                saved ? 'Nothing was changed on GitHub.' : 'Nothing was saved.'
            }`
        }
        if (clash.reason === 'not-owned' || clash.reason === 'changed-on-github') {
            const start =
                clash.reason === 'not-owned'
                    ? `${repo} already has the version file ${clash.file}, and this server has no record of writing it. It may come from a copy of a repository or branch, or from another writer.`
                    : `${repo} has a different ${clash.file} than the one this server last copied. It was edited on GitHub after this server's copy.`
            const action = reviewOffered
                ? `Cuttlely never overwrites GitHub without your approval. Open Review version file changes to compare both copies and approve, or ${
                      clash.reason === 'not-owned'
                          ? 'connect a repository or branch that nothing else copies to.'
                          : "put this server's last copy back at that path on GitHub and choose Try again."
                  }`
                : "Cuttlely never overwrites GitHub. Put this server's last copy back at that path on GitHub, or connect a different repository or branch."
            return `${start} ${action} ${saved ? 'Nothing was changed on GitHub.' : 'Nothing was saved.'}`
        }
        return `${repo} already has ${
            clash.file
        }, which this copy would replace. Cuttlely never overwrites GitHub. Move that file on GitHub, or connect a repository that does not already use that path. ${
            saved ? 'Nothing was changed on GitHub.' : 'Nothing was saved.'
        }`
    }

    private notOurHistory(repo: string, saved = false): string {
        return `${repo} on GitHub is not the history this server has. Cuttlely never overwrites GitHub. ${
            saved ? 'Nothing was changed on GitHub.' : 'Nothing was saved.'
        }`
    }

    // Fetch one branch into a temporary ref. The caller deletes the ref. A mismatch or a failed fetch saves nothing.
    private async fetchBranch(url: string, token: string, branch: string, dest: string, repo: string): Promise<void> {
        const dir = this.deps.store().dir
        await runGit(dir, ['update-ref', '-d', dest]).catch(() => undefined)
        const fetched = await this.git(
            ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', url, `refs/heads/${branch}:${dest}`],
            authEnv(url, token)
        )
        if (!fetched.ok) {
            const failure = classifyReadFailure(`${fetched.stderr}\n${fetched.stdout}`, repo, fetched.timedOut)
            const message =
                failure.kind === 'empty'
                    ? `GitHub did not answer the check for ${repo}. Nothing was saved.`
                    : `${failure.message} Nothing was saved.`
            throw new GithubError(400, message)
        }
    }

    // True only when a saved version is reachable. The history-start and graft metadata commits are not versions.
    private async remoteHasCuttlelyCommits(url: string, token: string, branch: string, repo: string): Promise<boolean> {
        const dir = this.deps.store().dir
        await this.fetchBranch(url, token, branch, ADOPT_REF, repo)
        try {
            const tip = await this.refSha(ADOPT_REF)
            if (!tip) return false
            const commits = (await runGit(dir, ['rev-list', '--max-count=5000', ADOPT_REF])).stdout
            for (const sha of commits.split('\n').filter(Boolean)) {
                if (await this.isRealVersionCommit(sha)) return true
            }
            return false
        } finally {
            await runGit(dir, ['update-ref', '-d', ADOPT_REF]).catch(() => undefined)
        }
    }

    // The remote tip is not one of this server's commits. Keep it, and copy version files on top when no path would be replaced.
    private async adoptExisting(
        remotePublish: string,
        branch: string,
        repo: string,
        url: string,
        token: string
    ): Promise<{ pushed: string | null; graft: string; latest: string | null }> {
        const dir = this.deps.store().dir
        await this.fetchBranch(url, token, branch, ADOPT_REF, repo)
        try {
            const tip = await this.refSha(ADOPT_REF)
            if (tip !== remotePublish) {
                throw new GithubError(409, `GitHub changed ${repo} while Cuttlely was checking it. Nothing was saved. Try again.`)
            }
            const head = await this.refSha('refs/heads/main')
            if (!head) throw new GithubError(409, 'Version history is off on this server.')
            const marker = await this.ourGraftTip(tip)
            if (marker) {
                const known = await this.refSha(marker.base)
                if (!known || !(await this.isAncestor(marker.base, head))) throw new GithubError(409, this.notOurHistory(repo))
                // A later file on GitHub stays. New versions go on top of that tip, and only when this still fast-forwards.
                if (!(await this.isAncestor(marker.sha, tip))) {
                    throw new GithubError(
                        409,
                        `${repo} on GitHub has changes that are not on this server, so nothing was saved. Cuttlely never overwrites GitHub.`
                    )
                }
                await this.ensureTree(marker.remote)
                const owned = await this.ownedPaths(repo, url, branch)
                await this.assertNoOverwrite(repo, url, branch, tip, marker.base, marker.base, head, owned, false)
                return { pushed: marker.base, graft: tip, latest: tip }
            }
            const direct = await this.directCopyBase(tip, head)
            if (direct) {
                await this.ensureTree(EMPTY_TREE)
                const owned = await this.ownedPaths(repo, url, branch)
                await this.assertNoOverwrite(repo, url, branch, tip, direct, direct, head, owned, false)
                return { pushed: direct, graft: tip, latest: tip }
            }
            await this.assertNoOverwrite(repo, url, branch, tip, null, null, head, new Set(), false)
            return { pushed: null, graft: tip, latest: tip }
        } finally {
            await runGit(dir, ['update-ref', '-d', ADOPT_REF]).catch(() => undefined)
        }
    }

    // The newest commit this server added, walking back from the tip. A later commit on GitHub hides it.
    private async ourGraftTip(tip: string): Promise<{ base: string; remote: string; sha: string } | null> {
        let sha: string | null = tip
        for (let i = 0; i < 5000 && sha; i++) {
            const marker = await this.graftMarker(sha)
            if (marker) return { ...marker, sha }
            sha = await this.refSha(`${sha}^`)
        }
        return null
    }

    private async graftMarker(sha: string): Promise<{ base: string; remote: string } | null> {
        let message = ''
        try {
            message = (await runGit(this.deps.store().dir, ['log', '-1', '--format=%B', sha])).stdout
        } catch {
            return null
        }
        const base = readTrailer(message, 'Base')
        const remote = readTrailer(message, 'Remote')
        if (!/^[0-9a-f]{40}$/.test(base) || !/^[0-9a-f]{40}$/.test(remote)) return null
        return { base, remote }
    }

    // A direct copy keeps the local commit id. On reconnect, the merge base is therefore proof that
    // the remote tip descends from a real version this server copied, without trusting a foreign Flow trailer.
    private async directCopyBase(tip: string, head: string): Promise<string | null> {
        let base = ''
        try {
            base = (await runGit(this.deps.store().dir, ['merge-base', tip, head])).stdout.trim()
            if (!/^[0-9a-f]{40}$/.test(base) || !(await this.isRealVersionCommit(base))) return null
        } catch {
            return null
        }
        return base
    }

    // The nearest saved version under a branch tip. Repository-side commits can sit above it, while
    // the environment-list note remains on the copied version commit.
    private async latestCopiedCommit(tip: string): Promise<string | null> {
        let log = ''
        try {
            log = (await runGit(this.deps.store().dir, ['rev-list', '--max-count=5000', tip])).stdout
        } catch {
            return null
        }
        for (const sha of log.split('\n').filter(Boolean)) {
            if (await this.isRealVersionCommit(sha)) return sha
        }
        return null
    }

    // Checks every local version that still has to be copied. The first comparison uses the fetched remote tree
    // and the last published tree; each later comparison uses the tree composed for the preceding local version.
    // A foreign clash saves nothing. Proven version-file clashes can be reviewed after the connection is saved.
    private async assertNoOverwrite(
        repo: string,
        url: string,
        branch: string,
        tip: string,
        published: string | null,
        replayFrom: string | null,
        head: string,
        owned: Set<string>,
        saved: boolean
    ): Promise<void> {
        const range = replayFrom ? `${replayFrom}..${head}` : head
        let listed = ''
        try {
            listed = (await runGit(this.deps.store().dir, ['rev-list', '--reverse', range])).stdout
        } catch {
            throw new GithubError(409, this.notOurHistory(repo))
        }
        const queuedCommits = listed
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        if (!queuedCommits.length) return
        const remoteTree = (await runGit(this.deps.store().dir, ['rev-parse', `${tip}^{tree}`])).stdout.trim()
        const boundary: ReplayBoundary = {
            remoteTip: tip,
            remoteTree,
            published,
            replayFrom,
            queuedCommits,
            localHead: head,
            owned,
            latestCopy: await this.latestCopy(repo, url, branch)
        }
        const plan = await this.reviewCopy(repo, url, branch, boundary, new Map())
        if (plan.kind === 'blocked') throw new GithubError(409, this.overwriteMessage(repo, plan.clash, saved))
    }

    private async ensureTree(sha: string): Promise<void> {
        const dir = this.deps.store().dir
        try {
            await runGit(dir, ['cat-file', '-e', sha])
        } catch {
            if (sha !== EMPTY_TREE) throw new Error(`missing tree ${sha}`)
            await this.gitStdin(['hash-object', '-t', 'tree', '-w', '--stdin'], '')
        }
    }

    private gitStdin(args: string[], input: string, env: Record<string, string> = {}): Promise<string> {
        const cwd = this.deps.store().dir
        return new Promise((resolve, reject) => {
            const child = spawn('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'core.quotepath=false', ...args], {
                cwd,
                env: gitEnv(cwd, env)
            })
            let stdout = ''
            let stderr = ''
            child.stdout.on('data', (chunk) => {
                stdout += String(chunk)
            })
            child.stderr.on('data', (chunk) => {
                stderr += String(chunk)
            })
            child.on('error', reject)
            child.on('close', (code) => {
                if (code === 0) resolve(stdout)
                else reject(new Error(`git ${args[0]} failed: ${stderr.trim()}`))
            })
            child.stdin.end(input)
        })
    }

    private async indexedTree(sha: string, trees: Map<string, IndexedTree>): Promise<IndexedTree> {
        const cached = trees.get(sha)
        if (cached) return cached
        await this.ensureTree(sha)
        const out = await runGit(this.deps.store().dir, ['ls-tree', '-r', '-z', sha])
        const files = new Map<string, TreeEntry>()
        const folded = new Map<string, string>()
        for (const record of out.stdout.split('\0')) {
            if (!record) continue
            const tab = record.indexOf('\t')
            if (tab < 0) continue
            const meta = record.slice(0, tab).split(' ')
            const file = record.slice(tab + 1)
            if (!file || meta.length < 3) continue
            files.set(file, { mode: meta[0], sha: meta[2] })
            const key = file.toLowerCase()
            if (!folded.has(key)) folded.set(key, file)
        }
        const indexed = { files, folded }
        trees.set(sha, indexed)
        return indexed
    }

    private keptName(file: string): boolean {
        return file.toLowerCase() === KEPT_PATH.toLowerCase()
    }

    private async missingLists(
        repo: string,
        url: string,
        branch: string,
        boundary: ReplayBoundary,
        trees: Map<string, IndexedTree>
    ): Promise<{ restore: string[]; keepDeleted: string[] } | undefined> {
        const { remoteTip: remote, published, localHead: local, owned } = boundary
        if (!published) return
        const first = boundary.queuedCommits[0]
        const latest = boundary.latestCopy
        if (!latest) return undefined
        const recorded = await this.readOwnedPaths(repo, url, branch, latest)
        if (!recorded) return
        const previous = await this.indexedTree(published, trees)
        const copied = await this.indexedTree(latest, trees)
        const tip = await this.indexedTree(remote, trees)
        const next = await this.indexedTree(first, trees)
        const head = await this.indexedTree(local, trees)
        const restore: string[] = []
        const keepDeleted: string[] = []
        const occupied = new Set<string>()
        for (const tree of [tip, next, head]) {
            for (const key of tree.folded.keys()) {
                if (key === 'flows') return
                if (key.startsWith('flows/')) occupied.add(key.split('/')[1])
            }
        }
        for (const file of [...owned].sort()) {
            const key = file.toLowerCase()
            if (tip.folded.has(key) || !previous.files.has(file)) continue
            const entry = copied.files.get(file)
            if (
                !recorded.has(file) ||
                !/^flows\/[a-z0-9_-]+\/[a-zA-Z0-9_./-]+$/.test(file) ||
                !entry ||
                entry.mode !== '100644' ||
                !sameTreeEntry(entry, previous.files.get(file)!)
            )
                return
            if (next.files.get(file)?.mode === '100644') restore.push(file)
            else {
                // A retired flow must be absent as a whole from both ends and the queued version.
                if (occupied.has(key.split('/')[1])) return
                keepDeleted.push(file)
            }
        }
        return restore.length + keepDeleted.length ? { restore, keepDeleted } : undefined
    }

    private async reviewCopy(
        repo: string,
        url: string,
        branch: string,
        boundary: ReplayBoundary,
        trees: Map<string, IndexedTree>
    ): Promise<CopyPlan> {
        const remote = await this.indexedTree(boundary.remoteTree, trees)
        let baseline = boundary.remoteTree
        let publishedBaseline = boundary.published
        let owned = new Set(boundary.owned)
        let restore: string[] = []
        let keepDeleted: string[] = []
        const approvedMissing = new Set<string>()
        const approvedReplace = new Map<string, TreeEntry>()
        const clashed = new Map<string, CopyReviewPath['reason']>()
        const versions = new Map<string, number>()
        const proofCache: VersionProofCache = new Map()
        let first: PathClash | undefined
        for (const [i, sha] of boundary.queuedCommits.entries()) {
            for (;;) {
                const clash = await this.clashPath(baseline, publishedBaseline, sha, owned, trees, approvedMissing, approvedReplace)
                if (!clash) break
                if (clash.kind === 'missing') {
                    if (i !== 0 || !boundary.published || approvedMissing.size) return { kind: 'blocked', clash }
                    const lists = await this.missingLists(repo, url, branch, boundary, trees)
                    if (!lists) return { kind: 'blocked', clash }
                    ;({ restore, keepDeleted } = lists)
                    for (const file of [...restore, ...keepDeleted]) approvedMissing.add(file)
                    for (const file of keepDeleted) owned.delete(file)
                } else {
                    const file = clash.file
                    const entry = remote.files.get(file)
                    const current = (await this.indexedTree(baseline, trees)).files.get(file)
                    const match = /^flows\/([a-z0-9_-]+)\/([a-zA-Z0-9_./-]+)$/.exec(file)
                    let local = await this.indexedTree(sha, trees)
                    let localSha = sha
                    if (!local.files.has(file)) {
                        localSha = `${sha}^`
                        local = await this.indexedTree(localSha, trees)
                    }
                    let proven = false
                    if (
                        match &&
                        entry &&
                        current &&
                        ['100644', '100755'].includes(entry.mode) &&
                        local.files.get(file)?.mode === '100644'
                    ) {
                        const [, folder, rel] = match
                        const manifestPath = `flows/${folder}/flow.json`
                        const id = await this.flowIdAt(boundary.remoteTree, manifestPath, proofCache)
                        const hex = id.replace(/-/g, '').toLowerCase()
                        proven =
                            FLOW_ID.test(id) &&
                            id === (await this.flowIdAt(localSha, manifestPath)) &&
                            (folder.endsWith(`--${hex.slice(0, 8)}`) || folder.endsWith(`--${hex}`)) &&
                            (await this.versionFileProof(boundary.remoteTree, folder, rel, proofCache))
                    }
                    if (!proven || !entry) return { kind: 'blocked', clash: { ...clash, reason: 'foreign' } }
                    const reason = owned.has(file) ? 'changed-on-github' : 'not-owned'
                    if (!current || !sameTreeEntry(current, entry) || clashed.has(file)) {
                        return { kind: 'blocked', clash: { ...clash, reason } }
                    }
                    clash.reason = reason
                    clashed.set(file, reason)
                    approvedReplace.set(file, entry)
                }
                first ??= clash
            }
            const tree = await this.composeTree(baseline, publishedBaseline, sha, owned, trees, approvedReplace)
            const before = await this.indexedTree(baseline, trees)
            const after = await this.indexedTree(tree, trees)
            for (const file of clashed.keys()) {
                const left = before.files.get(file)
                const right = after.files.get(file)
                if (left || right) {
                    if (!left || !right || !sameTreeEntry(left, right)) versions.set(file, (versions.get(file) ?? 0) + 1)
                }
            }
            owned = await this.ownedAfterTreeChange(owned, baseline, tree, trees)
            baseline = tree
            publishedBaseline = tree
        }
        if (!first) return { kind: 'clean' }
        const final = await this.indexedTree(baseline, trees)
        const replace: CopyReviewPath[] = []
        const remove: CopyReviewPath[] = []
        for (const file of [...clashed.keys()].sort()) {
            const github = approvedReplace.get(file)!
            const server = final.files.get(file) ?? null
            const row: CopyReviewPath = {
                file,
                reason: clashed.get(file)!,
                github,
                server,
                modeOnly: !!server && server.sha === github.sha && server.mode !== github.mode,
                unchanged: !!server && sameTreeEntry(server, github),
                versions: versions.get(file) ?? 1
            }
            ;(server ? replace : remove).push(row)
        }
        return { kind: 'review', first, restore, keepDeleted, replace, remove, approvedMissing, approvedReplace }
    }

    private sealReview(config: ActiveConfig, branch: string, boundary: ReplayBoundary, plan: CopyPlan & { kind: 'review' }): CopyReview {
        const outcomes = [...plan.replace, ...plan.remove]
            .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
            .map((row) => [row.file, row.reason, row.github.mode, row.github.sha, row.server ? 'replace' : 'remove', row.server])
        const reviewId = createHash('sha256')
            .update(
                JSON.stringify([
                    config.url,
                    config.credential.id,
                    config.connectedAt,
                    branch,
                    this.generation,
                    boundary.remoteTip,
                    boundary.published,
                    boundary.latestCopy,
                    boundary.localHead,
                    boundary.queuedCommits[0],
                    plan.restore,
                    plan.keepDeleted,
                    boundary.replayFrom,
                    outcomes
                ])
            )
            .digest('hex')
        return {
            reviewId,
            remote: boundary.remoteTip,
            local: boundary.localHead,
            restore: plan.restore,
            keepDeleted: plan.keepDeleted,
            replace: plan.replace,
            remove: plan.remove
        }
    }

    // The first path this version would replace. A README already on the remote is kept in any capitalization.
    // A path this server already copied may change when the remote still has those exact bytes.
    // A file and a directory that would occupy the same path, in any capitalization, is a clash.
    private async clashPath(
        tipSha: string,
        publishedSha: string | null,
        localSha: string,
        ownedPaths: Set<string>,
        trees: Map<string, IndexedTree>,
        approvedMissing?: ReadonlySet<string>,
        approvedReplace: ReadonlyMap<string, TreeEntry> = new Map()
    ): Promise<PathClash | null> {
        const tip = await this.indexedTree(tipSha, trees)
        const published = publishedSha ? await this.indexedTree(publishedSha, trees) : null
        const local = await this.indexedTree(localSha, trees)
        let localBefore: IndexedTree | null = null
        try {
            localBefore = await this.indexedTree(`${localSha}^`, trees)
        } catch {
            // The history-start commit has no parent and therefore no version paths to remove.
        }
        const owned = new Set([...ownedPaths].map((file) => file.toLowerCase()))
        const tipPaths = [...tip.files.keys()]
        for (const file of [...local.files.keys()].sort()) {
            const entry = local.files.get(file)!
            const fold = file.toLowerCase()
            const tipName = tip.folded.get(fold)
            if (tipName) {
                const existing = tip.files.get(tipName)!
                if (this.keptName(tipName) || this.keptName(file)) continue
                if (tipName === file && sameTreeEntry(existing, entry)) continue
                const publishedName = published?.folded.get(fold)
                const publishedEntry = publishedName ? published!.files.get(publishedName) : undefined
                // A file this server wrote, still holding those bytes and mode, can take the next version.
                // Any other different entry would replace what is already there.
                if (owned.has(fold) && publishedEntry && tipName === file && sameTreeEntry(existing, publishedEntry)) continue
                if (tipName === file && approvedReplace.has(file) && sameTreeEntry(existing, approvedReplace.get(file)!)) continue
                return tipName === file ? { file: tipName, kind: 'different' } : { file: publishedName || file, kind: 'missing' }
            }
            const publishedName = published?.folded.get(fold)
            if (publishedName && !approvedMissing?.has(file) && (!this.keptName(file) || owned.has(fold)))
                return { file: publishedName, kind: 'missing' }
            for (const other of tipPaths) {
                const left = fold
                const right = other.toLowerCase()
                if (right.startsWith(`${left}/`) || left.startsWith(`${right}/`)) return { file: other, kind: 'different' }
            }
        }
        if (localBefore) {
            for (const file of localBefore.files.keys()) {
                const fold = file.toLowerCase()
                if (!fold.startsWith('flows/') || local.folded.has(fold) || owned.has(fold) || this.keptName(file)) continue
                const tipName = tip.folded.get(fold)
                if (tipName) {
                    const approved = approvedReplace.get(file)
                    if (tipName === file && approved && sameTreeEntry(tip.files.get(tipName)!, approved)) continue
                    return { file: tipName, kind: 'different' }
                }
            }
        }
        if (published) {
            for (const file of published.files.keys()) {
                const fold = file.toLowerCase()
                if (!owned.has(fold) || local.folded.has(fold) || this.keptName(file)) continue
                const tipName = tip.folded.get(fold)
                if (!tipName && approvedMissing?.has(file)) continue
                if (!tipName) return { file, kind: 'missing' }
                const existing = tip.files.get(tipName)!
                const previous = published.files.get(file)!
                if (tipName !== file) return { file, kind: 'missing' }
                if (approvedReplace.has(file) && sameTreeEntry(existing, approvedReplace.get(file)!)) continue
                if (!sameTreeEntry(existing, previous)) return { file: tipName, kind: 'different' }
            }
        }
        return null
    }

    // Remote files stay, including files added after the last copy. This server's own files are brought up to
    // the version being copied when the remote still has the bytes this server wrote. The work tree is not touched.
    private async composeTree(
        tipSha: string,
        publishedSha: string | null,
        localSha: string,
        ownedPaths: Set<string>,
        trees: Map<string, IndexedTree>,
        approvedReplace: ReadonlyMap<string, TreeEntry> = new Map()
    ): Promise<string> {
        const dir = this.deps.store().dir
        const tip = await this.indexedTree(tipSha, trees)
        const published = publishedSha ? await this.indexedTree(publishedSha, trees) : null
        const local = await this.indexedTree(localSha, trees)
        const owned = new Set([...ownedPaths].map((file) => file.toLowerCase()))
        const index = path.join(dir, '.git', `graft-index-${process.pid}`)
        const env = { GIT_INDEX_FILE: index }
        fs.rmSync(index, { force: true })
        try {
            await runGit(dir, ['read-tree', tipSha], env)
            const lines: string[] = []
            for (const file of [...local.files.keys()].sort()) {
                const entry = local.files.get(file)!
                const fold = file.toLowerCase()
                const tipName = tip.folded.get(fold)
                if (tipName) {
                    if (this.keptName(tipName) || this.keptName(file)) continue
                    const existing = tip.files.get(tipName)!
                    if (tipName === file && sameTreeEntry(existing, entry)) continue
                    const publishedName = published?.folded.get(fold)
                    const publishedEntry = publishedName ? published!.files.get(publishedName) : undefined
                    const approved = approvedReplace.get(file)
                    if (
                        tipName === file &&
                        ((approved && sameTreeEntry(existing, approved)) ||
                            (owned.has(fold) && publishedEntry && sameTreeEntry(existing, publishedEntry)))
                    ) {
                        lines.push(`${entry.mode} ${entry.sha}\t${file}`)
                    }
                    continue
                }
                if (this.keptName(file)) continue
                lines.push(`${entry.mode} ${entry.sha}\t${file}`)
            }
            let localBefore: IndexedTree | null = null
            try {
                localBefore = await this.indexedTree(`${localSha}^`, trees)
            } catch {
                // The history start has no paths to delete.
            }
            const deletions = new Set([
                ...(published?.files.keys() ?? []),
                ...[...approvedReplace.keys()].filter((file) => localBefore?.files.has(file))
            ])
            for (const file of [...deletions].sort()) {
                const fold = file.toLowerCase()
                if (local.folded.has(fold) || this.keptName(file)) continue
                const tipName = tip.folded.get(fold)
                if (tipName !== file) continue
                const existing = tip.files.get(file)!
                const previous = published?.files.get(file)
                const approved = approvedReplace.get(file)
                if ((approved && sameTreeEntry(existing, approved)) || (owned.has(fold) && previous && sameTreeEntry(existing, previous))) {
                    lines.push(`0 ${'0'.repeat(40)}\t${file}`)
                }
            }
            if (lines.length) await this.gitStdin(['update-index', '--index-info'], `${lines.join('\n')}\n`, env)
            return (await runGit(dir, ['write-tree'], env)).stdout.trim()
        } finally {
            fs.rmSync(index, { force: true })
            fs.rmSync(`${index}.lock`, { force: true })
        }
    }

    private async ownedAfterTreeChange(
        ownedPaths: Set<string>,
        beforeSha: string,
        afterSha: string,
        trees: Map<string, IndexedTree>
    ): Promise<Set<string>> {
        if (beforeSha === afterSha) return new Set(ownedPaths)
        const before = await this.indexedTree(beforeSha, trees)
        const after = await this.indexedTree(afterSha, trees)
        const next = new Map([...ownedPaths].map((file) => [file.toLowerCase(), file]))
        const folds = new Set([...before.folded.keys(), ...after.folded.keys()])
        for (const fold of folds) {
            const priorName = before.folded.get(fold)
            const afterName = after.folded.get(fold)
            const beforeEntry = priorName ? before.files.get(priorName) : undefined
            const afterEntry = afterName ? after.files.get(afterName) : undefined
            if (priorName === afterName && beforeEntry && afterEntry && sameTreeEntry(beforeEntry, afterEntry)) continue
            next.delete(fold)
            if (afterName && !this.keptName(afterName)) next.set(fold, afterName)
        }
        return new Set(next.values())
    }

    private async directOwnedPaths(sha: string): Promise<Set<string>> {
        const tree = await this.indexedTree(sha, new Map())
        return new Set(tree.files.keys())
    }

    private async ownedEntriesMatch(leftSha: string, rightSha: string, ownedPaths: Set<string>): Promise<boolean> {
        const trees = new Map<string, IndexedTree>()
        const left = await this.indexedTree(leftSha, trees)
        const right = await this.indexedTree(rightSha, trees)
        for (const file of ownedPaths) {
            const fold = file.toLowerCase()
            const leftName = left.folded.get(fold)
            const rightName = right.folded.get(fold)
            if (!leftName || !rightName || leftName !== rightName) return false
            if (!sameTreeEntry(left.files.get(leftName)!, right.files.get(rightName)!)) return false
        }
        return true
    }

    private readBlobBytes(object: string): Promise<Buffer> {
        const dir = this.deps.store().dir
        return new Promise((resolve, reject) => {
            execFile(
                'git',
                ['cat-file', 'blob', object],
                {
                    cwd: dir,
                    env: gitEnv(dir),
                    encoding: 'buffer',
                    maxBuffer: 64 * 1024 * 1024
                },
                (error, stdout) => (error ? reject(error) : resolve(stdout))
            )
        })
    }

    private versionFileValue(tipSha: string, folder: string, rel: string, cache: VersionProofCache): Promise<any> {
        const key = `${tipSha}:flows/${folder}/${rel}`
        if (!cache.has(key)) {
            cache.set(
                key,
                this.readBlobBytes(key)
                    .then((bytes) => {
                        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
                        return rel.endsWith('.json') ? JSON.parse(text) : text
                    })
                    .catch(() => undefined)
            )
        }
        return cache.get(key)!
    }

    private async versionFileProof(tipSha: string, folder: string, rel: string, cache: VersionProofCache): Promise<boolean> {
        const object = (value: any): boolean => !!value && typeof value === 'object' && !Array.isArray(value)
        const name = '[A-Za-z0-9_-][A-Za-z0-9_.-]*'
        const nodePath = new RegExp(`^nodes/(${name})\\.json$`)
        const definition = new RegExp(`^nodes/(${name})\\.definition\\.json$`)
        const prompt = new RegExp(`^prompts/${name}\\.md$`)
        if (
            !/^[a-z0-9_-]+$/.test(folder) ||
            !(['flow.json', 'edges.json', 'layout.json'].includes(rel) || nodePath.test(rel) || prompt.test(rel))
        )
            return false
        const read = (file: string) => this.versionFileValue(tipSha, folder, file, cache)
        const manifest = await read('flow.json')
        if (
            !object(manifest) ||
            manifest.formatVersion !== 1 ||
            typeof manifest.id !== 'string' ||
            !FLOW_ID.test(manifest.id) ||
            typeof manifest.name !== 'string' ||
            !Array.isArray(manifest.nodes) ||
            !manifest.nodes.every((node: any) => object(node) && typeof node.id === 'string' && typeof node.file === 'string')
        )
            return false
        const listed = new Set<string>(manifest.nodes.map((node: any) => node.file))
        const value = await read(rel)
        if (rel === 'flow.json') return true
        if (rel === 'edges.json') return Array.isArray(value) && value.every(object)
        if (rel === 'layout.json') return object(value) && object(value.nodes)
        const sibling = definition.exec(rel)
        if (sibling) return object(value) && listed.has(`nodes/${sibling[1]}.json`)
        if (nodePath.test(rel)) return listed.has(rel) && object(value) && typeof value.id === 'string' && object(value.data)
        if (typeof value !== 'string' || value.includes('\0')) return false
        for (const file of listed) {
            if (!nodePath.test(file) || definition.test(file)) continue
            if (!(await this.versionFileProof(tipSha, folder, file, cache))) continue
            const node = await read(file)
            if (object(node.data.inputs) && Object.values(node.data.inputs).some((input: any) => object(input) && input.$text === rel))
                return true
        }
        return false
    }

    async reviewFile(reviewId: string, file: string) {
        return this.withStorage(async () => {
            const review = this.recovery
            if (!review || reviewId !== review.reviewId) {
                throw new GithubError(409, 'This review is no longer current. Try again to check GitHub.')
            }
            const row = [...review.replace, ...review.remove].find((entry) => entry.file === file)
            if (!row) throw new GithubError(404, 'This file is not in the current review.')
            const side = async (entry: TreeEntry) => {
                const bytes = await this.readBlobBytes(entry.sha)
                const binary = bytes.includes(0)
                const truncated = bytes.length > 256 * 1024
                const text = binary ? null : new TextDecoder().decode(bytes.subarray(0, 256 * 1024), { stream: truncated })
                return { text, truncated, binary }
            }
            return { file, reason: row.reason, github: await side(row.github), server: row.server ? await side(row.server) : null }
        })
    }

    private async flowIdAt(revision: string, file: string, cache?: VersionProofCache): Promise<string> {
        try {
            if (cache) {
                const match = /^flows\/([a-z0-9_-]+)\/flow\.json$/.exec(file)
                if (!match) return ''
                const manifest = await this.versionFileValue(revision, match[1], 'flow.json', cache)
                return typeof manifest?.id === 'string' ? manifest.id : ''
            }
            const text = (await runGit(this.deps.store().dir, ['show', `${revision}:${file}`])).stdout
            const id = JSON.parse(text)?.id
            return typeof id === 'string' ? id : ''
        } catch {
            return ''
        }
    }

    private async hasFlowTrailer(sha: string): Promise<boolean> {
        try {
            const body = (await runGit(this.deps.store().dir, ['log', '-1', '--format=%B', sha])).stdout
            return Boolean(readTrailer(body, 'Flow'))
        } catch {
            return false
        }
    }

    // A real version has the complete trailer envelope and its matching flow folder in the tree. A deletion
    // instead changes the tree by removing that folder.
    private async isRealVersionCommit(sha: string): Promise<boolean> {
        if (!/^[0-9a-f]{40}$/.test(sha)) return false
        let body = ''
        try {
            body = (await runGit(this.deps.store().dir, ['log', '-1', '--format=%B', sha])).stdout
        } catch {
            return false
        }
        const flow = readTrailer(body, 'Flow')
        const kind = readTrailer(body, 'Kind')
        const name = readTrailer(body, 'Name')
        if (!FLOW_ID.test(flow) || !VERSION_KINDS.has(kind) || !name) return false
        const expected = flowFolderName({ id: flow, name })
        const full = `${expected.split('--')[0]}--${flow.replace(/-/g, '')}`
        const candidates = new Set([`flows/${expected}`, `flows/${full}`])
        if (kind !== 'delete') {
            for (const folder of candidates) {
                if ((await this.flowIdAt(sha, `${folder}/flow.json`)) === flow) return true
            }
            return false
        }
        let changed = ''
        try {
            changed = (await runGit(this.deps.store().dir, ['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', sha]))
                .stdout
        } catch {
            return false
        }
        const folders = new Set<string>()
        for (const file of changed.split('\0').filter(Boolean)) {
            const parts = file.split('/')
            const folder = parts.length >= 3 && parts[0] === 'flows' ? `flows/${parts[1]}` : ''
            if (candidates.has(folder)) folders.add(folder)
        }
        for (const folder of folders) {
            const meta = `${folder}/flow.json`
            if (!(await this.flowIdAt(sha, meta)) && (await this.flowIdAt(`${sha}^`, meta)) === flow) return true
        }
        return false
    }

    // A copied version commit is useful to another server only when all of that version's files are in its tree.
    // The root README is the deliberate exception: an existing repository keeps its own README.
    private async carriesVersionFiles(treeSha: string, localSha: string, trees: Map<string, IndexedTree>): Promise<boolean> {
        const tree = await this.indexedTree(treeSha, trees)
        const local = await this.indexedTree(localSha, trees)
        for (const [file, entry] of local.files) {
            if (this.keptName(file)) continue
            const copied = tree.files.get(file)
            if (!copied || !sameTreeEntry(copied, entry)) return false
        }
        try {
            const before = await this.indexedTree(`${localSha}^`, trees)
            for (const file of before.files.keys()) {
                const fold = file.toLowerCase()
                if (fold.startsWith('flows/') && !local.folded.has(fold) && tree.folded.has(fold)) return false
            }
        } catch {
            // A root commit has no earlier version paths to verify as absent.
        }
        return true
    }

    // One local version, parented on the remote history, with the same message plus the local and remote ids.
    private async commitGraft(tree: string, parent: string, localSha: string, foreign: string): Promise<string> {
        const dir = this.deps.store().dir
        const raw = (await runGit(dir, ['log', '-1', '--format=%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%B', localSha])).stdout
        const [name, email, date, cname, cemail, cdate, body = ''] = raw.split('\x1f')
        let message = body.endsWith('\n') ? body : `${body}\n`
        if (!readTrailer(message, 'Base')) message += `${trailerLine('Base', localSha)}\n`
        if (!readTrailer(message, 'Remote')) message += `${trailerLine('Remote', foreign)}\n`
        const file = path.join(dir, '.git', `graft-message-${process.pid}`)
        fs.writeFileSync(file, message)
        try {
            return (
                await runGit(dir, ['commit-tree', tree, '-p', parent, '-F', file], {
                    GIT_AUTHOR_NAME: name,
                    GIT_AUTHOR_EMAIL: email,
                    GIT_AUTHOR_DATE: date,
                    GIT_COMMITTER_NAME: cname,
                    GIT_COMMITTER_EMAIL: cemail,
                    GIT_COMMITTER_DATE: cdate
                })
            ).stdout.trim()
        } finally {
            fs.rmSync(file, { force: true })
        }
    }

    // Fetch the previous tip named in the listing and require this server's list on that tip. Absent, unverified
    // and a different list are the same refusal, and nothing is saved.
    private async requireSourceNote(plan: ActivePlan, refs: string[], repo: string, url: string, token: string): Promise<string> {
        const from = sourceTitle(plan.environments, plan.environment)
        const refused = new GithubError(
            400,
            `Connect the repository your ${from} server copies to. This one has no versions from ${from} yet.`
        )
        const sourceSha = plan.sourceBranch ? this.listedSha(refs, `refs/heads/${plan.sourceBranch}`) : ''
        if (!sourceSha || !this.listedSha(refs, ENVIRONMENT_NOTE_REMOTE)) throw refused
        const dir = this.deps.store().dir
        await runGit(dir, ['update-ref', '-d', CONNECT_SOURCE_REF]).catch(() => undefined)
        const fetched = await this.git(
            ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', url, `refs/heads/${plan.sourceBranch}:${CONNECT_SOURCE_REF}`],
            authEnv(url, token)
        )
        const tip = fetched.ok ? await this.refSha(CONNECT_SOURCE_REF) : null
        await runGit(dir, ['update-ref', '-d', CONNECT_SOURCE_REF]).catch(() => undefined)
        if (!fetched.ok || tip !== sourceSha) throw refused
        if (!(await this.latestCopiedCommit(sourceSha))) throw refused
        const note = await this.environmentNoteCheck(
            {
                repo,
                url,
                token,
                credential: { id: '', name: '', workspaceId: '' },
                connectedAt: null,
                endpoint: endpointForUrl(url)
            },
            sourceSha,
            plan,
            this.generation
        )
        if (note.kind !== 'match') throw refused
        return sourceSha
    }

    // Checks the repository and token, then saves the connection and starts the first copy.
    // A pasted token is saved as a new Github API credential in this workspace, after the check passes.
    async connect(
        input: { repo?: string; branch?: string; token?: string; credentialId?: string; credentialName?: string; host?: string },
        workspaceId?: string
    ): Promise<GithubStatus> {
        if (!this.deps.enabled()) throw new GithubError(409, 'Version history is off on this server.')
        if (!workspaceId) throw new GithubError(400, 'No active workspace.')
        return this.withStorage(() => this.withEnvironmentLock(() => this.connectBody(input, workspaceId)))
    }

    private async connectBody(
        input: { repo?: string; branch?: string; token?: string; credentialId?: string; credentialName?: string; host?: string },
        workspaceId: string
    ): Promise<GithubStatus> {
        if (input.branch !== undefined && !validGithubBranch(input.branch)) throw new GithubError(400, 'Choose a valid branch name.')
        const endpoint = githubEndpoint(input?.host ?? '')
        const { repo, url } = parseRepo(String(input?.repo ?? ''), endpoint)
        const picked = await this.tokenFrom(input, workspaceId, endpoint)
        const token = picked.token
        const store = this.deps.store()
        await store.ensure()
        const opened = this.capturedPlan(input.branch)
        if (input.branch && !isLegacyChain(opened.environments) && input.branch !== (opened.publishBranch || opened.sourceBranch)) {
            throw new GithubError(409, 'This branch is set by the environment list. Disconnect and update that list to change it.')
        }
        if (opened.invalid) throw new GithubError(409, LIST_UNREADABLE)
        if (!opened.reads && !opened.copies) throw new GithubError(409, PICK_ENVIRONMENT)
        const reading = opened.reads && !opened.copies
        if (this.readSaved()) await this.backfillActiveLatestCopy(this.capturedPlan())
        else await this.backfillLatestCopy(repo, url, opened.publishBranch)

        // Every ref, not just main: a repository with only master, trunk or a tag is not empty.
        const check = await this.git(['ls-remote', url], authEnv(url, token), CHECK_TIMEOUT_MS)
        if (!check.ok) {
            const failure = classifyFailure(check.stderr, repo, check.timedOut)
            this.log(`[versions] GitHub check for ${repo} failed: ${scrub(check.stderr, token)}`)
            const message =
                failure.kind === 'auth'
                    ? `GitHub did not accept this token for ${repo}, or the repository is not there. Use a token that can ${
                          reading ? 'read' : 'read and write'
                      } Contents on that repository.`
                    : failure.kind === 'network'
                    ? endpoint.kind === 'github.com'
                        ? `Could not reach GitHub to check ${repo}. Nothing was saved. Try again in a moment.`
                        : `Could not reach ${endpoint.host} to check ${repo}. Nothing was saved. Try again in a moment.`
                    : `GitHub did not answer the check for ${repo}. Nothing was saved.`
            throw new GithubError(400, message)
        }
        const refs = check.stdout
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => /\srefs\//.test(line))
        if (input.branch && isLegacyChain(opened.environments) && refs.length && !this.listedSha(refs, `refs/heads/${input.branch}`)) {
            throw new GithubError(409, 'The selected branch is no longer available. Reload the branches and choose again.')
        }
        // The list can be saved while the listing is in flight. Check the list that is on disk now.
        let accepted = await this.acceptConnection(this.capturedPlan(input.branch), refs, repo, url, token)
        // And again immediately before the connection file is written, so a later list is not saved under the earlier check.
        const fresh = this.capturedPlan(input.branch)
        if (!this.sameConnectPlan(fresh, accepted.plan)) accepted = await this.acceptConnection(fresh, refs, repo, url, token)
        const confirm = this.capturedPlan(input.branch)
        if (!this.sameConnectPlan(confirm, accepted.plan)) throw new GithubError(409, LIST_UNREADABLE)
        const plan = accepted.plan
        const pushed = accepted.pushed
        const graft = accepted.graft
        const latest = accepted.latest

        this.generation += 1
        this.clearTimer()
        const credential =
            picked.credential ||
            (await this.deps.credentials.create({
                name: credentialLabel(input?.credentialName, repo),
                token,
                workspaceId,
                host: endpoint.host
            }))
        const saved: SavedConfig = {
            version: 1,
            repo,
            branch: isLegacyChain(plan.environments) ? plan.publishBranch || plan.sourceBranch || undefined : undefined,
            credential: { id: credential.id, name: credential.name, workspaceId },
            connectedAt: new Date(this.now()).toISOString(),
            remote: url,
            host: endpoint.host
        }
        const file = this.configPath()
        const temp = `${file}.${process.pid}.tmp`
        fs.writeFileSync(temp, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600 })
        fs.renameSync(temp, file)
        try {
            fs.chmodSync(file, 0o600)
        } catch {
            // best effort on file systems without modes
        }
        if (pushed) await runGit(store.dir, ['update-ref', PUSHED_REF, pushed])
        else await runGit(store.dir, ['update-ref', '-d', PUSHED_REF]).catch(() => undefined)
        if (graft) await runGit(store.dir, ['update-ref', GRAFT_REF, graft])
        else await runGit(store.dir, ['update-ref', '-d', GRAFT_REF]).catch(() => undefined)
        if (latest && plan.publishBranch) {
            const owned = await this.ownershipAtAcceptedTip(repo, url, plan.publishBranch, latest)
            await this.rememberLatestCopy(repo, url, plan.publishBranch, latest, owned)
            await this.clearPendingCopy(repo, url, plan.publishBranch)
        }
        // A new connection starts from what this repository holds now.
        await runGit(store.dir, ['update-ref', '-d', INCOMING_REF]).catch(() => undefined)
        this.resetState()
        this.known = true
        this.log(`[versions] Connected version history to GitHub ${repo}.`)
        await this.sync(plan)
        return this.status()
    }

    // Forgets the repository. Nothing on GitHub changes, and the credential stays in Credentials.
    async disconnect(): Promise<GithubStatus> {
        return this.withStorage(() => this.disconnectBody())
    }

    private async disconnectBody(): Promise<GithubStatus> {
        this.generation += 1
        this.clearTimer()
        const store = this.deps.store()
        if (fs.existsSync(path.join(store.dir, '.git'))) {
            try {
                await this.backfillActiveLatestCopy(this.capturedPlan())
            } catch (error) {
                // An unreadable connection has no validated scope, but it must remain removable.
                if (!(error instanceof GithubError) || error.message !== CONNECTION_UNREADABLE) throw error
            }
            fs.rmSync(this.configPath(), { force: true })
            await runGit(store.dir, ['update-ref', '-d', PUSHED_REF]).catch(() => undefined)
            await runGit(store.dir, ['update-ref', '-d', GRAFT_REF]).catch(() => undefined)
            await runGit(store.dir, ['update-ref', '-d', INCOMING_REF]).catch(() => undefined)
        }
        this.resetState()
        this.known = false
        this.log('[versions] Disconnected version history from GitHub.')
        return this.status()
    }

    // Copy now, without waiting for the next try.
    async tryNow(reviewId?: string, acknowledgeOverwrite = false): Promise<GithubStatus> {
        const config = await this.config()
        if (!config) throw new GithubError(409, 'GitHub is not connected.')
        if (reviewId !== undefined) {
            await this.withStorage(async () => {
                const review = this.recovery
                if (
                    typeof reviewId !== 'string' ||
                    !review ||
                    review.reviewId !== reviewId ||
                    !this.copyHold ||
                    this.running ||
                    this.state !== 'stopped'
                ) {
                    throw new GithubError(409, 'This review is no longer current. Try again to check GitHub.')
                }
                if (review.replace.length + review.remove.length > 0 && acknowledgeOverwrite !== true) {
                    throw new GithubError(
                        409,
                        'This review replaces or removes version files on GitHub. Reload this page to review those changes, then approve. Nothing was changed on GitHub.'
                    )
                }
                this.clearTimer()
                this.failures = 0
                this.copyHold = null
                this.recovery = undefined
                await this.syncBody(undefined, review)
            })
            return this.status()
        }
        this.clearTimer()
        this.failures = 0
        this.recovery = undefined
        // Try again is the operator intervening. A stopped copy may run once more.
        this.copyHold = null
        await this.sync()
        return this.status()
    }

    // A new version was committed. Copy it soon. Never throws.
    notify(): void {
        try {
            // The last environment copies nothing, so its own saves never start a copy.
            if (this.state === 'stopped' || !this.plan().copies) return
            this.schedule(this.deps.debounceMs ?? 3000, true)
        } catch {
            // never break a save
        }
    }

    // At server start: copy anything saved while GitHub could not be reached.
    start(): void {
        this.known = true
        this.schedule(this.deps.debounceMs ?? 10_000)
    }

    stop(): void {
        this.clearTimer()
    }

    // Waits for a copy in progress. Used by tests.
    async idle(): Promise<void> {
        while (this.running) await this.running
    }

    private resetState(): void {
        this.state = 'waiting'
        this.message = ''
        this.failures = 0
        this.nextTryAt = null
        this.lastCopiedAt = null
        this.lastCopiedVersion = null
        this.lastCheckedAt = null
        this.copyHold = null
        this.recovery = undefined
        this.notedHead = null
        this.notedFingerprint = null
    }

    private clearTimer(): void {
        if (this.timer) clearTimeout(this.timer)
        this.timer = null
        if (this.state === 'retrying') this.nextTryAt = null
    }

    private schedule(delayMs: number, followUp = false): void {
        if (this.timer) {
            if (this.state === 'retrying') return
            clearTimeout(this.timer)
        }
        this.timer = setTimeout(() => {
            this.timer = null
            if (this.running) {
                // A save during a copy runs again when this pass finishes. A poll that comes due mid-pass waits.
                if (followUp) this.again = true
                else this.schedule(delayMs, false)
                return
            }
            void this.sync().catch(() =>
                this.log('[versions] GitHub sync could not access its durable state. Check database connectivity and retry.')
            )
        }, delayMs)
        if (typeof this.timer.unref === 'function') this.timer.unref()
    }

    // One copy at a time. A version saved while a copy runs is copied right after.
    // A plan passed from connect is the one that passed the check. That copy does not read the file again.
    sync(pinned?: ActivePlan): Promise<void> {
        return this.withStorage(() => this.syncBody(pinned))
    }

    private syncBody(pinned?: ActivePlan, approval?: CopyReview): Promise<void> {
        if (pinned) this.pinnedPlan = pinned
        if (this.running) {
            this.again = true
            return this.running
        }
        const gate: { run?: Promise<void> } = {}
        gate.run = (async () => {
            try {
                do {
                    this.again = false
                    const plan = this.pinnedPlan ?? this.capturedPlan()
                    if (plan.invalid) {
                        this.state = 'stopped'
                        this.message = LIST_UNREADABLE
                        this.nextTryAt = null
                        return
                    }
                    if (!plan.reads && !plan.copies) {
                        this.state = 'stopped'
                        this.message = PICK_ENVIRONMENT
                        this.nextTryAt = null
                        return
                    }
                    await this.backfillActiveLatestCopy(plan)
                    if (plan.reads) await this.readOnce(plan)
                    // A read that is not ready must not be followed by a copy in the same pass.
                    // A copy that already stopped for a reason the operator has to fix is not retried by the next read.
                    const readReady = !plan.reads || this.state === 'up-to-date'
                    if (plan.copies && readReady && !this.copyHold) await this.pushOnce(plan, approval)
                    // An approval applies to exactly one attempt, never a retry or another queued pass.
                    approval = undefined
                    if (this.copyHold) {
                        this.state = 'stopped'
                        this.message = this.copyHold
                        this.nextTryAt = null
                        // The read that ran before the copy stopped may already have consumed its timer.
                        if (plan.reads && !this.timer) this.schedule(this.deps.checkEveryMs ?? DEFAULT_CHECK_EVERY_MS)
                    }
                } while (this.again && this.state !== 'stopped' && this.state !== 'retrying')
            } catch (error) {
                const reading = this.readOnly()
                this.log(`[versions] GitHub ${reading ? 'check' : 'copy'} failed: ${scrub((error as Error)?.message || String(error))}`)
                // Never sit in "waiting": try again later like any other failure.
                this.scheduleRetry(
                    reading
                        ? this.fromLabel() === 'Dev'
                            ? 'Something went wrong while looking for new versions from Dev.'
                            : `Something went wrong while looking for new versions from ${this.fromLabel()}.`
                        : 'Something went wrong while copying to GitHub.',
                    reading
                )
            } finally {
                this.pinnedPlan = null
                // Yield so this.running is assigned before we clear it when the body never awaits.
                await Promise.resolve()
                if (this.running === gate.run) this.running = null
            }
        })()
        this.running = gate.run
        return gate.run
    }

    private async pushOnce(plan: ActivePlan, approval?: CopyReview): Promise<void> {
        const generation = this.generation
        if (!this.deps.enabled()) return
        const branch = plan.publishBranch
        if (plan.invalid || !branch) {
            this.state = 'stopped'
            this.message = LIST_UNREADABLE
            this.nextTryAt = null
            return
        }
        let config: ActiveConfig | null
        try {
            config = await this.config()
        } catch (error) {
            this.holdCopy((error as Error).message)
            return
        }
        // The file can go bad while the credential is read. Do not publish anywhere else, including main.
        if (!config || generation !== this.generation) return
        if (this.readEnvironment().invalid) {
            this.state = 'stopped'
            this.message = LIST_UNREADABLE
            this.nextTryAt = null
            return
        }
        const store = this.deps.store()
        await store.ensure()
        await this.backfillLatestCopy(config.repo, config.url, branch)
        const head = await this.refSha('refs/heads/main')
        const base = await this.refSha(PUSHED_REF)
        const graft = await this.refSha(GRAFT_REF)
        const looked = await this.lookupTip(config, branch)
        if (generation !== this.generation) return
        if (looked.kind === 'error') {
            if (looked.retry) this.scheduleRetry(looked.message)
            else this.holdCopy(looked.message)
            return
        }
        const remoteTip = looked.kind === 'tip' ? looked.sha : ''
        if (approval && (approval.local !== head || approval.remote !== remoteTip)) {
            this.holdCopy('Versions changed during review. Try again to check the latest files.')
            return
        }
        if (!(await this.remoteDescendsLatestCopy(config.repo, config.url, branch, remoteTip))) {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        if (base && head && !(await this.isAncestor(base, head))) {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        if (!head || head === base) {
            // A graft records the list on the commit this server added. A pre-existing tip is left alone.
            let notedOn = head
            if (graft && head && head === base) notedOn = (await this.graftMarker(graft)) ? graft : null
            const noted = notedOn ? await this.publishEnvironmentNote(config, notedOn, plan, generation) : true
            if (generation !== this.generation) return
            if (!noted) {
                this.scheduleRetry(LIST_NOTE_FAILED)
                return
            }
            if (this.state === 'stopped') return
            this.state = 'up-to-date'
            this.failures = 0
            this.nextTryAt = null
            return
        }

        const hit = await this.scanRange(base, head)
        // Disconnected or switched while scanning: never copy with the old connection.
        if (generation !== this.generation) return
        if (hit) {
            this.holdCopy(
                `Not copied to GitHub: version ${hit.sha.slice(0, 7)} has secret-shaped text (${hit.pattern}) in ${
                    hit.file
                }. Nothing was copied.`
            )
            this.log(`[versions] ${this.message}`)
            return
        }
        if (graft) {
            await this.pushGraft(config, plan, generation, store, head, base, graft, branch, approval)
            return
        }
        if (looked.kind === 'tip' && base && !(await this.isAncestor(looked.sha, head)) && (await this.isAncestor(base, looked.sha))) {
            await this.pushGraft(config, plan, generation, store, head, base, looked.sha, branch, approval)
            return
        }
        if (approval) {
            this.holdCopy('The copy path changed. Try again to check the latest files.')
            return
        }
        if (looked.kind === 'tip' && !(await this.isAncestor(looked.sha, head))) {
            this.holdCopy(
                `${config.repo} on GitHub has changes that are not on this server, so copying stopped. Cuttlely never overwrites GitHub.`
            )
            return
        }

        this.state = 'copying'
        const intendedOwned = await this.directOwnedPaths(head)
        await this.rememberPendingCopy(config.repo, config.url, branch, base, head, intendedOwned)
        const result = await this.git(
            ['push', '--porcelain', '--no-verify', config.url, `${head}:refs/heads/${branch}`],
            authEnv(config.url, config.token)
        )
        if (result.ok) {
            const durable = await this.rememberLatestCopy(config.repo, config.url, branch, head, intendedOwned)
            if (durable === head) await this.clearPendingCopy(config.repo, config.url, branch)
            if (generation !== this.generation) return
            if (durable !== head) {
                this.again = true
                return
            }
            await runGit(store.dir, ['update-ref', PUSHED_REF, head])
            const noted = await this.publishEnvironmentNote(config, head, plan, generation)
            if (generation !== this.generation) return
            if (!noted) {
                this.scheduleRetry(LIST_NOTE_FAILED)
                return
            }
            this.copyHold = null
            this.state = 'up-to-date'
            this.message = ''
            this.failures = 0
            this.nextTryAt = null
            this.lastCopiedAt = new Date(this.now()).toISOString()
            this.lastCopiedVersion = head.slice(0, 7)
            return
        }
        const failure = classifyFailure(`${result.stderr}\n${result.stdout}`, config.repo, result.timedOut)
        this.log(`[versions] Copy to GitHub ${config.repo} failed (${failure.kind}): ${scrub(result.stderr, config.token)}`)
        if (!failure.retry) {
            this.holdCopy(failure.message)
            return
        }
        this.scheduleRetry(failure.message)
    }

    // The publish branch as it is now. Missing means the branch is not there yet. The fetched objects stay.
    private async lookupTip(
        config: ActiveConfig,
        branch: string
    ): Promise<{ kind: 'missing' } | { kind: 'tip'; sha: string } | { kind: 'error'; message: string; retry: boolean }> {
        const dir = this.deps.store().dir
        await runGit(dir, ['update-ref', '-d', ADOPT_REF]).catch(() => undefined)
        const fetched = await this.git(
            ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', config.url, `refs/heads/${branch}:${ADOPT_REF}`],
            authEnv(config.url, config.token)
        )
        if (!fetched.ok) {
            const failure = classifyReadFailure(`${fetched.stderr}\n${fetched.stdout}`, config.repo, fetched.timedOut)
            if (failure.kind === 'empty') return { kind: 'missing' }
            return { kind: 'error', message: failure.message, retry: failure.retry }
        }
        const sha = await this.refSha(ADOPT_REF)
        await runGit(dir, ['update-ref', '-d', ADOPT_REF]).catch(() => undefined)
        if (!sha) return { kind: 'missing' }
        return { kind: 'tip', sha }
    }

    // Adds this server's versions on top of the remote history and fast-forwards that branch. Clashes need explicit approval.
    // A tip that moved forward, with this server's copy still under it, gets the new versions on top of that tip.
    private async pushGraft(
        config: ActiveConfig,
        plan: ActivePlan,
        generation: number,
        store: VersionStore,
        head: string,
        base: string | null,
        graft: string,
        branch: string,
        approval?: CopyReview
    ): Promise<void> {
        const dir = store.dir
        const looked = await this.lookupTip(config, branch)
        if (generation !== this.generation) return
        if (looked.kind === 'error') {
            if (looked.retry) this.scheduleRetry(looked.message)
            else this.holdCopy(looked.message)
            return
        }
        if (looked.kind === 'missing') {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        const remoteTip = looked.sha
        if (!(await this.remoteDescendsLatestCopy(config.repo, config.url, branch, remoteTip))) {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        // The branch must descend from the latest remote commit this server recorded, whether or not
        // an older graft marker is still reachable after a branch reset.
        if (graft && !(await this.isAncestor(graft, remoteTip))) {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        const marker = await this.ourGraftTip(remoteTip)
        let origin = remoteTip
        let published: string | null = null
        let replayFrom: string | null = base
        if (marker) {
            if (!(await this.isAncestor(marker.sha, remoteTip))) {
                this.holdCopy(
                    `${config.repo} on GitHub has changes that are not on this server, so copying stopped. Cuttlely never overwrites GitHub.`
                )
                return
            }
            const known = await this.refSha(marker.base)
            if (!known || !(await this.isAncestor(marker.base, head))) {
                this.holdCopy(this.notOurHistory(config.repo, true))
                return
            }
            origin = marker.remote
            published = marker.base
            replayFrom = marker.base
        } else if (base && (await this.isAncestor(base, remoteTip)) && !(await this.isAncestor(remoteTip, head))) {
            origin = EMPTY_TREE
            const accepted = await this.latestCopy(config.repo, config.url, branch)
            const owned = await this.ownedPaths(config.repo, config.url, branch)
            const acceptedVersion = accepted === remoteTip && (await this.isRealVersionCommit(remoteTip))
            const acceptedUnchanged = accepted === remoteTip && (await this.ownedEntriesMatch(base, remoteTip, owned))
            published = acceptedVersion || acceptedUnchanged ? remoteTip : base
            replayFrom = base
        } else if (base && graft !== remoteTip) {
            // The recorded copy is not under this tip. A first copy still in progress keeps that tip.
            this.holdCopy(
                `${config.repo} on GitHub has changes that are not on this server, so copying stopped. Cuttlely never overwrites GitHub.`
            )
            return
        }
        let parent = remoteTip
        let parentTree = ''
        try {
            await this.ensureTree(origin)
            parentTree = (await runGit(dir, ['rev-parse', '--verify', `${parent}^{tree}`])).stdout.trim()
        } catch {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        let listed = ''
        try {
            listed = (await runGit(dir, ['rev-list', '--reverse', replayFrom ? `${replayFrom}..${head}` : head])).stdout
        } catch {
            this.holdCopy(this.notOurHistory(config.repo, true))
            return
        }
        const trees = new Map<string, IndexedTree>()
        let owned = await this.ownedPaths(config.repo, config.url, branch)
        const reviewedBase = await this.latestCopy(config.repo, config.url, branch)
        const queuedCommits = listed
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        let confirmed = false
        let copyPlan: CopyPlan = { kind: 'clean' }
        if (queuedCommits.length) {
            try {
                const boundary: ReplayBoundary = {
                    remoteTip,
                    remoteTree: parentTree,
                    published,
                    replayFrom,
                    queuedCommits,
                    localHead: head,
                    owned,
                    latestCopy: reviewedBase
                }
                copyPlan = await this.reviewCopy(config.repo, config.url, branch, boundary, trees)
                if (generation !== this.generation) return
                if (copyPlan.kind !== 'review' && approval) {
                    this.holdCopy('The conflict changed. Try again to check the latest files.')
                    return
                }
                if (copyPlan.kind === 'blocked') {
                    this.holdCopy(this.overwriteMessage(config.repo, copyPlan.clash, true))
                    return
                }
                if (copyPlan.kind === 'review') {
                    const review = this.sealReview(config, branch, boundary, copyPlan)
                    if (review.reviewId !== approval?.reviewId) {
                        this.holdCopy(this.overwriteMessage(config.repo, copyPlan.first, true, true))
                        this.recovery = review
                        return
                    }
                    confirmed = true
                    for (const file of copyPlan.keepDeleted) owned.delete(file)
                }
            } catch {
                this.holdCopy(this.notOurHistory(config.repo, true))
                return
            }
        }
        const approvedMissing = copyPlan.kind === 'review' ? copyPlan.approvedMissing : new Set<string>()
        const approvedReplace = copyPlan.kind === 'review' ? copyPlan.approvedReplace : new Map<string, TreeEntry>()
        let baseline = remoteTip
        let publishedBaseline = published
        let created = false
        for (const sha of queuedCommits) {
            if (generation !== this.generation) return
            const clash = await this.clashPath(baseline, publishedBaseline, sha, owned, trees, approvedMissing, approvedReplace)
            if (clash) {
                this.holdCopy(
                    approval
                        ? 'The conflict changed. Try again to check the latest files.'
                        : this.overwriteMessage(config.repo, clash, true)
                )
                return
            }
            const tree = await this.composeTree(baseline, publishedBaseline, sha, owned, trees, approvedReplace)
            const version = await this.isRealVersionCommit(sha)
            if (version && !(await this.carriesVersionFiles(tree, sha, trees))) {
                this.holdCopy(this.notOurHistory(config.repo, true))
                return
            }
            // The history start has no version of its own, so an unchanged tree can be left out.
            // A version commit still has to land: its message is what another server reads, even when
            // every file already matches the repository.
            owned = await this.ownedAfterTreeChange(owned, baseline, tree, trees)
            baseline = tree
            publishedBaseline = tree
            if (tree === parentTree && !version) continue
            parent = await this.commitGraft(tree, parent, sha, origin)
            parentTree = tree
            created = true
        }
        if (approval && copyPlan.kind === 'review') {
            const final = await this.indexedTree(baseline, trees)
            if (
                copyPlan.replace.some((row) => !final.files.has(row.file) || !sameTreeEntry(final.files.get(row.file)!, row.server!)) ||
                copyPlan.remove.some((row) => final.files.has(row.file))
            ) {
                this.holdCopy('The conflict changed. Try again to check the latest files.')
                return
            }
        }
        if (generation !== this.generation) return
        if (created) {
            this.state = 'copying'
            const acceptedBefore = await this.latestCopy(config.repo, config.url, branch)
            if (approval && (!confirmed || acceptedBefore !== reviewedBase || (await this.refSha('refs/heads/main')) !== head)) {
                this.holdCopy('Versions changed during review. Try again to check the latest files.')
                return
            }
            if (generation !== this.generation) return
            await this.rememberPendingCopy(config.repo, config.url, branch, acceptedBefore, parent, owned)
            const result = await this.git(
                ['push', '--porcelain', '--no-verify', config.url, `${parent}:refs/heads/${branch}`],
                authEnv(config.url, config.token)
            )
            const durable = result.ok ? await this.rememberLatestCopy(config.repo, config.url, branch, parent, owned) : null
            if (durable === parent) await this.clearPendingCopy(config.repo, config.url, branch)
            if (generation !== this.generation) return
            if (durable && durable !== parent) {
                this.again = true
                return
            }
            if (!result.ok) {
                const failure = classifyFailure(`${result.stderr}\n${result.stdout}`, config.repo, result.timedOut)
                this.log(`[versions] Copy to GitHub ${config.repo} failed (${failure.kind}): ${scrub(result.stderr, config.token)}`)
                if (!failure.retry) {
                    this.holdCopy(failure.message)
                    return
                }
                this.scheduleRetry(failure.message)
                return
            }
            await runGit(dir, ['update-ref', GRAFT_REF, parent])
        } else if (graft !== remoteTip && (await this.graftMarker(remoteTip))) {
            // The copy landed, and this process stopped before recording it. The tip is already ours.
            await runGit(dir, ['update-ref', GRAFT_REF, remoteTip])
            const acceptedOwned = await this.ownershipAtAcceptedTip(config.repo, config.url, branch, remoteTip)
            await this.rememberLatestCopy(config.repo, config.url, branch, remoteTip, acceptedOwned)
            await this.clearPendingCopy(config.repo, config.url, branch)
        } else if (marker) {
            const acceptedOwned = await this.ownershipAtAcceptedTip(config.repo, config.url, branch, remoteTip)
            await this.rememberLatestCopy(config.repo, config.url, branch, remoteTip, acceptedOwned)
            await this.clearPendingCopy(config.repo, config.url, branch)
        } else if (published) {
            const acceptedOwned = await this.ownershipAtAcceptedTip(config.repo, config.url, branch, remoteTip)
            await this.rememberLatestCopy(config.repo, config.url, branch, remoteTip, acceptedOwned)
            await this.clearPendingCopy(config.repo, config.url, branch)
        }
        await runGit(dir, ['update-ref', PUSHED_REF, head])
        const notedOn = created ? parent : (await this.graftMarker(remoteTip)) ? remoteTip : null
        const note = created ? { base: head, remote: origin } : notedOn ? await this.graftMarker(notedOn) : null
        // A pre-existing tip is not a version. Record the list only on a commit this server added.
        if (note) {
            const noted = await this.publishEnvironmentNote(config, notedOn, plan, generation)
            if (generation !== this.generation) return
            if (!noted) {
                this.scheduleRetry(LIST_NOTE_FAILED)
                return
            }
        }
        if (generation !== this.generation) return
        this.copyHold = null
        this.state = 'up-to-date'
        this.message = ''
        this.failures = 0
        this.nextTryAt = null
        if (created) {
            this.lastCopiedAt = new Date(this.now()).toISOString()
            this.lastCopiedVersion = head.slice(0, 7)
        }
    }

    // Remembers a copy that needs the operator. Later reads must not clear it or try the copy again.
    private holdCopy(message: string): void {
        this.recovery = undefined
        this.copyHold = message
        this.state = 'stopped'
        this.message = message
        this.nextTryAt = null
    }

    // Prod: reads the newest versions from Dev into INCOMING_REF. It writes nothing to the repository and never
    // changes local main, the work tree, a draft or Live: promoting a version is always a person's choice.
    private async readOnce(plan: ActivePlan): Promise<void> {
        const generation = this.generation
        if (!this.deps.enabled()) return
        const branch = plan.sourceBranch
        if (plan.invalid || !branch) {
            this.state = 'stopped'
            this.message = LIST_UNREADABLE
            this.nextTryAt = null
            return
        }
        let config: ActiveConfig | null
        try {
            config = await this.config()
        } catch (error) {
            this.state = 'stopped'
            this.message = (error as Error).message
            return
        }
        // The file can go bad while the credential is read. Do not fetch main in its place.
        if (!config || generation !== this.generation) return
        if (this.readEnvironment().invalid) {
            this.state = 'stopped'
            this.message = LIST_UNREADABLE
            this.nextTryAt = null
            return
        }
        await this.deps.store().ensure()
        this.state = 'copying'
        const result = await this.git(
            ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', config.url, `+refs/heads/${branch}:${INCOMING_NEXT_REF}`],
            authEnv(config.url, config.token)
        )
        const dir = this.deps.store().dir
        const drop = (ref: string) => runGit(dir, ['update-ref', '-d', ref]).catch(() => undefined)
        if (generation !== this.generation) {
            await drop(INCOMING_NEXT_REF)
            return
        }
        const failure = result.ok ? null : classifyReadFailure(`${result.stderr}\n${result.stdout}`, config.repo, result.timedOut)
        if (!failure) {
            const next = await runGit(dir, ['rev-parse', '--verify', '-q', `${INCOMING_NEXT_REF}^{commit}`]).catch(() => null)
            const sha = next?.stdout.trim()
            if (sha) {
                if (!(await this.remoteDescendsLatestCopy(config.repo, config.url, branch, sha))) {
                    await drop(INCOMING_NEXT_REF)
                    this.state = 'stopped'
                    this.message = this.notOurHistory(config.repo, true)
                    this.nextTryAt = null
                    return
                }
                if (!(await this.latestCopiedCommit(sha))) {
                    await drop(INCOMING_NEXT_REF)
                    const forged = await this.hasFlowTrailer(sha)
                    this.state = forged ? 'stopped' : 'waiting'
                    this.message = forged ? this.noDevVersions(config.repo) : ''
                    this.nextTryAt = null
                    this.schedule(this.deps.checkEveryMs ?? DEFAULT_CHECK_EVERY_MS)
                    return
                }
                const note = await this.environmentNoteCheck(config, sha, plan, generation)
                if (generation !== this.generation) {
                    await drop(INCOMING_NEXT_REF)
                    return
                }
                // A transport error retries. A notes ref with no note for this tip, or a different list, does not
                // install the new versions and does not drop versions that were already accepted.
                if (note.kind === 'transport') {
                    await drop(INCOMING_NEXT_REF)
                    this.scheduleRetry(note.message, true)
                    return
                }
                const namedReader = !isLegacyChain(plan.environments)
                // A matching note installs this tip, including one published after the connect listing.
                // A later environment never installs a tip whose note is missing or a different list.
                // The saved Dev and Prod pair still offers versions when the repository has no record at all.
                if ((namedReader && note.kind !== 'match') || note.kind === 'mismatch' || note.kind === 'unverified') {
                    await drop(INCOMING_NEXT_REF)
                    this.state = 'stopped'
                    this.message = note.kind === 'mismatch' ? LIST_MISMATCH : LIST_UNVERIFIED
                    this.nextTryAt = null
                    this.schedule(this.deps.checkEveryMs ?? DEFAULT_CHECK_EVERY_MS)
                    return
                }
                const durable = await this.rememberLatestCopy(config.repo, config.url, branch, sha, undefined, true)
                if (generation !== this.generation) {
                    await drop(INCOMING_NEXT_REF)
                    return
                }
                if (durable !== sha) {
                    await drop(INCOMING_NEXT_REF)
                    this.state = 'stopped'
                    this.message = this.notOurHistory(config.repo, true)
                    this.nextTryAt = null
                    return
                }
                await runGit(dir, ['update-ref', INCOMING_REF, sha])
            }
            await drop(INCOMING_NEXT_REF)
            // Disconnect may have run while the ref moved: it never leaves a read behind.
            if (generation !== this.generation) {
                await drop(INCOMING_REF)
                return
            }
        } else if (failure.kind === 'empty') {
            await drop(INCOMING_NEXT_REF)
            if (await this.latestCopy(config.repo, config.url, branch)) {
                this.state = 'stopped'
                this.message = this.notOurHistory(config.repo, true)
                this.nextTryAt = null
                return
            }
            // A first read may see an empty repository before the previous environment has copied.
            await drop(INCOMING_REF)
            if (generation !== this.generation) return
            this.state = 'waiting'
            this.message = ''
            this.failures = 0
            this.nextTryAt = null
            this.lastCheckedAt = new Date(this.now()).toISOString()
            this.schedule(this.deps.checkEveryMs ?? DEFAULT_CHECK_EVERY_MS)
            return
        }
        if (!failure) {
            this.state = 'up-to-date'
            this.message = ''
            this.failures = 0
            this.nextTryAt = null
            this.lastCheckedAt = new Date(this.now()).toISOString()
            this.schedule(this.deps.checkEveryMs ?? DEFAULT_CHECK_EVERY_MS)
            return
        }
        this.log(`[versions] Reading GitHub ${config.repo} failed (${failure.kind}): ${scrub(result.stderr, config.token)}`)
        this.scheduleRetry(failure.message, true)
    }

    // Records this server's list on the copied commit and publishes that note. Fetches and merges any note
    // already on the remote first, so two publishers can both land. True only when this tip's note is on the remote.
    private async publishEnvironmentNote(
        config: ActiveConfig,
        head: string | null,
        plan: ActivePlan,
        generation: number
    ): Promise<boolean> {
        if (!head) return true
        if (plan.invalid || !plan.environments.length || generation !== this.generation) return false
        const fingerprint = environmentListFingerprint(plan.environments)
        // Done only when this commit and this list were recorded, and the remote note still says so.
        if (this.notedHead === head && this.notedFingerprint === fingerprint && (await this.remoteNoteMatches(config, head, fingerprint))) {
            return true
        }
        const dir = this.deps.store().dir
        for (let attempt = 0; attempt < NOTE_PUSH_ATTEMPTS; attempt++) {
            if (generation !== this.generation) return false
            const fetched = await this.fetchNoteRef(config, NOTE_REMOTE_CACHE)
            if (fetched.kind === 'transport') continue
            if (fetched.kind === 'present' && !(await this.mergeRemoteNotes(dir))) continue
            if (!(await this.writeLocalNote(dir, head, fingerprint))) continue
            if (generation !== this.generation) return false
            const pushed = await this.pushRemoteNotes(config)
            if (pushed === 'ok' && (await this.remoteNoteMatches(config, head, fingerprint))) {
                this.notedHead = head
                this.notedFingerprint = fingerprint
                return true
            }
        }
        this.log(`[versions] Could not record the environment list on ${config.repo}.`)
        return false
    }

    // present: the remote has refs/notes/commits. absent: that ref does not exist. transport: the fetch failed otherwise.
    private async fetchNoteRef(
        config: ActiveConfig,
        destination: string
    ): Promise<{ kind: 'present' } | { kind: 'absent' } | { kind: 'transport'; message: string }> {
        const dir = this.deps.store().dir
        await runGit(dir, ['update-ref', '-d', destination]).catch(() => undefined)
        const result = await this.git(
            ['fetch', '--no-tags', '--no-recurse-submodules', '--quiet', config.url, `${ENVIRONMENT_NOTE_REMOTE}:${destination}`],
            authEnv(config.url, config.token)
        )
        if (result.ok) return { kind: 'present' }
        const failure = classifyReadFailure(`${result.stderr}\n${result.stdout}`, config.repo, result.timedOut)
        if (failure.kind === 'empty') return { kind: 'absent' }
        return { kind: 'transport', message: failure.message }
    }

    private async mergeRemoteNotes(dir: string): Promise<boolean> {
        try {
            await runGit(dir, ['notes', 'merge', '-q', '-s', 'cat_sort_uniq', NOTE_REMOTE_CACHE], NOTE_ENV)
            return true
        } catch (error) {
            await runGit(dir, ['notes', 'merge', '--abort']).catch(() => undefined)
            this.log(`[versions] Could not combine environment lists: ${scrub((error as Error)?.message || String(error))}`)
            return false
        }
    }

    private async writeLocalNote(dir: string, head: string, fingerprint: string): Promise<boolean> {
        try {
            let existing = ''
            try {
                existing = (await runGit(dir, ['notes', 'show', head])).stdout.trim()
            } catch {
                existing = ''
            }
            if (existing !== fingerprint) await runGit(dir, ['notes', 'add', '-f', '-m', fingerprint, head], NOTE_ENV)
            return true
        } catch (error) {
            this.log(`[versions] Could not record the environment list: ${scrub((error as Error)?.message || String(error))}`)
            return false
        }
    }

    private async pushRemoteNotes(config: ActiveConfig): Promise<'ok' | 'rejected' | 'error'> {
        const result = await this.git(
            ['push', '--porcelain', '--no-verify', config.url, `${ENVIRONMENT_NOTE_REMOTE}:${ENVIRONMENT_NOTE_REMOTE}`],
            authEnv(config.url, config.token)
        )
        if (result.ok) return 'ok'
        const text = `${result.stderr}\n${result.stdout}`.toLowerCase()
        if (
            text.includes('non-fast-forward') ||
            text.includes(['fetch', 'first'].join(' ')) ||
            text.includes('[rejected]') ||
            text.includes('updates were rejected')
        ) {
            return 'rejected'
        }
        this.log(`[versions] Could not publish the environment list: ${scrub(result.stderr, config.token)}`)
        return 'error'
    }

    // Reads the note back from the remote, so a push that did not land this tip is not treated as done.
    private async remoteNoteMatches(config: ActiveConfig, head: string, fingerprint: string): Promise<boolean> {
        const fetched = await this.fetchNoteRef(config, NOTE_REMOTE_CACHE)
        if (fetched.kind !== 'present') return false
        try {
            const note = (await runGit(this.deps.store().dir, ['notes', '--ref=remote-list', 'show', head])).stdout.trim()
            return note === fingerprint
        } catch {
            return false
        }
    }

    // match: the note equals this server's list. absent: the remote has no notes ref at all (the one fail-open window).
    // unverified: the notes ref exists but this tip has no note. mismatch: the note is a different list.
    // transport: the notes fetch failed for a reason other than a missing notes ref.
    private async environmentNoteCheck(
        config: ActiveConfig,
        sha: string,
        plan: ActivePlan,
        generation: number
    ): Promise<{ kind: 'match' | 'mismatch' | 'unverified' | 'absent' } | { kind: 'transport'; message: string }> {
        if (plan.invalid || !plan.environments.length || generation !== this.generation) {
            return { kind: 'transport', message: LIST_UNREADABLE }
        }
        const fetched = await this.fetchNoteRef(config, ENVIRONMENT_NOTE_LOCAL)
        if (fetched.kind === 'absent') return { kind: 'absent' }
        if (fetched.kind === 'transport') return fetched
        let note = ''
        try {
            note = (await runGit(this.deps.store().dir, ['notes', '--ref=environment-list', 'show', sha])).stdout.trim()
        } catch {
            note = ''
        }
        if (!note) {
            const copied = await this.latestCopiedCommit(sha)
            if (copied && copied !== sha) {
                try {
                    note = (await runGit(this.deps.store().dir, ['notes', '--ref=environment-list', 'show', copied])).stdout.trim()
                } catch {
                    note = ''
                }
            }
        }
        if (!note) return { kind: 'unverified' }
        return note === environmentListFingerprint(plan.environments) ? { kind: 'match' } : { kind: 'mismatch' }
    }

    private scheduleRetry(reason: string, reading = this.readOnly()): void {
        const waits = this.deps.retryMs?.length ? this.deps.retryMs : DEFAULT_RETRY_MS
        const wait = waits[Math.min(this.failures, waits.length - 1)]
        this.failures += 1
        this.state = 'retrying'
        this.nextTryAt = this.now() + wait
        this.message = reading
            ? `${reason} Live flows keep working. Cuttlely tries again on its own.`
            : `${reason} Publishing keeps working. Cuttlely tries again on its own.`
        if (this.timer) clearTimeout(this.timer)
        this.timer = setTimeout(() => {
            this.timer = null
            void this.sync().catch(() =>
                this.log('[versions] GitHub sync could not access its durable state. Check database connectivity and retry.')
            )
        }, wait)
        if (typeof this.timer.unref === 'function') this.timer.unref()
    }

    // The commits about to be copied, checked with the same patterns as a commit: the lines each one adds,
    // and its title, trailers and author (a deleted flow's name, for example, is only in its title).
    // git's output is read line by line as it streams, so a long history or a large flow never fills a buffer.
    // Every pattern matches within one line, so a line-by-line check finds what a whole-file check would.
    private scanRange(base: string | null, head: string): Promise<{ sha: string; file: string; pattern: string } | null> {
        const dir = this.deps.store().dir
        return new Promise((resolve, reject) => {
            const child = spawn(
                'git',
                [
                    '-c',
                    'core.quotepath=false',
                    'log',
                    '-p',
                    '--no-color',
                    '--no-ext-diff',
                    '--format=%x00commit %H%n%an <%ae>%n%cn <%ce>%n%B%x00end',
                    base ? `${base}..${head}` : head
                ],
                { cwd: dir, env: gitEnv(dir), stdio: ['ignore', 'pipe', 'pipe'] }
            )
            let done = false
            let sha = ''
            let inMeta = false
            let inHeader = false
            let file = ''
            let stderr = ''
            const finish = (hit: { sha: string; file: string; pattern: string } | null, error?: Error) => {
                if (done) return
                done = true
                lines.close()
                if (child.exitCode === null) child.kill()
                if (error) reject(error)
                else resolve(hit)
            }
            const check = (text: string, name: string) => {
                const hits = scanForSecrets({ [name]: text })
                if (hits.length) finish({ sha, file: name === 'message' ? 'its title or details' : name, pattern: hits[0].pattern })
            }
            const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
            lines.on('line', (line) => {
                if (done) return
                if (line.startsWith('\u0000commit ')) {
                    sha = line.slice('\u0000commit '.length).trim()
                    inMeta = true
                    inHeader = false
                    file = ''
                    return
                }
                if (inMeta) {
                    const end = line.indexOf('\u0000end')
                    if (end >= 0) inMeta = false
                    check(end >= 0 ? line.slice(0, end) : line, 'message')
                    return
                }
                // File headers sit between "diff --git" and the first "@@". After that, every "+" line is
                // added content, even one that starts with "+++".
                if (line.startsWith('diff --git ')) {
                    inHeader = true
                    file = ''
                    return
                }
                if (inHeader) {
                    if (line.startsWith('@@')) inHeader = false
                    else if (line.startsWith('+++ ')) file = line.replace(/^\+\+\+ (b\/)?/, '')
                    return
                }
                if (line.startsWith('+') && file) check(line.slice(1), file)
            })
            child.stderr.on('data', (chunk) => {
                if (stderr.length < 4000) stderr += String(chunk)
            })
            child.on('error', (error) => finish(null, error))
            child.on('close', (code) => {
                if (done) return
                // Let readline hand over the last lines before deciding.
                setImmediate(() => {
                    if (code === 0) finish(null)
                    else finish(null, new Error(`git log exited ${code}: ${stderr.trim().slice(0, 300)}`))
                })
            })
        })
    }
}
