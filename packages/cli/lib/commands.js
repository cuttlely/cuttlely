import { browserSession, readSession, sessionCommand, sessionProject } from './session.js'
import { releaseCommand } from './release.js'
import { anchorCommand } from './anchor.js'
import { localCanvas, remoteCanvas } from './flow.js'
import { writeExclusive } from './canvas.js'
import { readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { DEFAULT_SERVER } from './check.js'
import { createRemote, CliError } from './remote.js'
import { harnessCommand } from './harness.js'
import { runPrediction } from './run.js'
import { eventWriter, render, outputError } from './output.js'

const input = ['input', 'input-file']
const creation = ['kind', 'name', 'request-id']
const publication = ['expect-live', 'expect-draft', 'check-id']
const applyOptions = ['file', 'expect-live', 'expect-draft']
const remoteOptions = ['server', 'timeout']
const commands = {
    capabilities: { local: true },
    'agent-guide': { local: true, flags: ['out'] },
    login: { flags: ['no-browser'], required: ['server'] },
    whoami: {},
    logout: {},
    doctor: {},
    'project diagnose': { local: true, args: ['REPORT'] },
    'project repair': { local: true, args: ['FILE'], flags: ['report', 'patch', 'out', 'kind'], required: ['report', 'patch', 'out'] },
    'project catalog': { flags: ['kind'], required: ['kind', 'server'] },
    'project create': { flags: [...creation, 'file'], required: [...creation, 'file', 'server'] },
    'project contract-export': { args: ['ID'], flags: ['kind', 'out'], required: ['kind', 'server', 'out'] },
    'project contract-diff': { args: ['ID'], flags: ['kind', 'file'], required: ['kind', 'server', 'file'] },
    'project contract-apply': { args: ['ID'], flags: ['kind', 'file', 'receipt'], required: ['kind', 'server', 'file', 'receipt'] },
    'project discover': { args: ['ID'], flags: ['kind'], required: ['kind', 'server'] },
    'project state': { args: ['ID'], flags: ['kind'], required: ['kind', 'server'] },
    'project lifecycle': { args: ['ID'], flags: ['kind'], required: ['kind', 'server'] },
    'project archive': { args: ['ID'], flags: ['kind', 'revision'], required: ['kind', 'revision', 'server'] },
    'project restore': { args: ['ID'], flags: ['kind', 'revision'], required: ['kind', 'revision', 'server'] },
    'project delete': { args: ['ID'], flags: ['kind', 'revision', 'yes'], required: ['kind', 'revision', 'server'] },
    'project plan': { args: ['ID'], flags: ['kind', 'file'], required: ['kind', 'server', 'file'] },
    'project apply': {
        args: ['ID'],
        flags: ['kind', 'file', 'expect-live', 'expect-draft'],
        required: ['kind', 'server', 'file', 'expect-live', 'expect-draft']
    },
    'project test': { args: ['ID'], flags: ['kind', 'receipt', 'wait'], required: ['kind', 'server', 'receipt'] },
    'project check': { args: ['ID'], flags: ['kind', 'receipt', 'wait'], required: ['kind', 'server', 'receipt'] },
    'project deploy': { args: ['ID'], flags: ['kind', 'receipt'], required: ['kind', 'server', 'receipt'] },
    'project trace': { args: ['ID'], flags: ['kind', 'run-id'], required: ['kind', 'server', 'run-id'] },
    'project setup': { local: true, flags: ['out'], required: ['out'] },
    'project init': { local: true, flags: ['kind', 'out', 'catalog', 'profile', 'harness', 'source', 'with'], required: ['kind', 'out'] },
    'project schema': { local: true, flags: ['kind', 'out'], required: ['kind', 'out'] },
    'project nodes': { local: true, flags: ['kind', 'name', 'search', 'out'], required: ['kind'] },
    'project validate': { local: true, args: ['FILE'], flags: ['kind'] },
    'project inspect': { local: true, args: ['FILE'], flags: ['kind'] },
    'project diff': { local: true, args: ['BEFORE', 'AFTER'], flags: ['kind'] },
    'project patch': { local: true, args: ['FILE'], flags: ['kind', 'patch', 'out'], required: ['patch', 'out'] },
    'project add': {
        local: true,
        args: ['FILE'],
        flags: ['kind', 'node', 'id', 'to', 'port', 'with', 'out'],
        required: ['node', 'id', 'out']
    },
    'project connect': {
        local: true,
        args: ['FILE'],
        flags: ['kind', 'from', 'to', 'port', 'out'],
        required: ['from', 'to', 'port', 'out']
    },
    'project layout': { local: true, args: ['FILE'], flags: ['out'], required: ['out'] },
    'project pull': { args: ['ID'], flags: ['out', 'draft', 'credentials'], required: ['out', 'server'] },
    'project portable': { local: true, args: ['FILE'], flags: ['kind', 'credentials', 'out'], required: ['credentials', 'out'] },

    test: { flags: ['flow', 'expect-live', 'expect-draft', 'gate'], required: ['flow', 'expect-live', 'expect-draft', 'gate', 'server'] },
    'flow init': { local: true, flags: ['kind', 'out'], required: ['kind', 'out'] },
    'flow validate': { args: ['FILE'], flags: ['remote', 'flow'] },
    'flow pull': { args: ['ID'], flags: ['out', 'draft'], required: ['out'] },
    'flow plan': { args: ['ID'], flags: ['file'], required: ['file'] },
    'flow apply': { args: ['ID'], flags: applyOptions, required: applyOptions },
    'flow create': { flags: creation, required: [...creation, 'server'] },
    'flow import': { args: ['FILE'], flags: creation, required: [...creation, 'server'] },
    'flow publish': { args: ['ID'], flags: publication, required: [...publication, 'server'] },
    deploy: { flags: ['flow', ...publication], required: ['flow', ...publication, 'server'] },
    'flow inspect': { args: ['ID'] },
    'flow versions': { args: ['ID'] },
    run: { args: ['ID'], flags: [...input, 'stream'] },
    'harness run': { args: ['NAME'], flags: [...input, 'chat-id'] },
    'harness status': { args: ['NAME', 'RUN_ID'] },
    'harness result': { args: ['NAME', 'RUN_ID'], flags: ['wait'] }
}
const switches = new Set(['no-browser', 'stream', 'wait', 'remote', 'draft', 'gate', 'yes'])
const definitions = Object.entries(commands).map(([name, spec]) => ({
    name,
    args: spec.args || [],
    required: spec.required || [],
    flags: [...(spec.flags || []), ...(spec.local ? [] : remoteOptions), 'output'],
    remote: spec.local ? 'local' : 'unknown'
}))

export const developerHelp = definitions
    .map(({ name, args, flags, required }) =>
        [
            '  cuttlely',
            name,
            ...args,
            ...flags
                .filter((f) => required.includes(f) || ![...remoteOptions, 'output', 'input-file'].includes(f))
                .map((f) =>
                    f === 'input'
                        ? '(--input TEXT | --input-file FILE|-)'
                        : required.includes(f)
                        ? '--' + f + (switches.has(f) ? '' : ' VALUE')
                        : '[--' + f + (switches.has(f) ? '' : ' VALUE') + ']'
                )
        ].join(' ')
    )
    .concat([
        '  After browser login, omit --server for project state, discover, plan and apply.',
        '  Dashboard lifecycle: cuttlely project lifecycle|archive|restore|delete ID --kind DASHFLOW --server URL.',
        '  Archive, restore and delete need --revision from project lifecycle. Delete also needs --yes.',
        '  Use whoami to list your projects. For project state the ID can also be an exact, unique name.',
        '  Use logout to revoke the saved session.',
        '  Remote options: --server URL, --timeout SECONDS. Reads CUTTLELY_URL and CUTTLELY_API_KEY.',
        '  --output text|json for these commands. Use --output ndjson with run --stream.'
    ])

export const isDeveloperCommand = (word) => definitions.some((d) => d.name.split(' ')[0] === word)
const fail = (message) => {
    throw new CliError('usage', message)
}
function parse(argv, useSession) {
    const name = ['flow', 'harness', 'project'].includes(argv[0]) ? argv.slice(0, 2).join(' ') : argv[0]
    const def = definitions.find((d) => d.name === name)
    if (!def) fail('Unknown subcommand. See cuttlely --help.')
    const args = []
    const flags = Object.create(null)
    const words = argv.slice(name.split(' ').length)
    for (let i = 0; i < words.length; i++) {
        const word = words[i]
        if (!word.startsWith('-')) {
            args.push(word)
            continue
        }
        if (!word.startsWith('--')) fail('Unknown option. See cuttlely --help.')
        const [key] = word.slice(2).split('=')
        if (!def.flags.includes(key) || key in flags) fail('Unsupported or repeated flag. See cuttlely --help.')
        const inline = word.includes('=')
        if (switches.has(key)) {
            if (inline) fail('This switch takes no value.')
            flags[key] = true
            continue
        }
        const value = inline ? word.slice(key.length + 3) : words[++i]
        if (!value || (!inline && value.startsWith('--'))) fail('Missing value for --' + key)
        flags[key] = value
    }
    if (args.length !== def.args.length) fail('Expected: cuttlely ' + [name, ...def.args].join(' '))
    for (const key of def.required) if (!flags[key] && !(useSession && sessionProject(name) && key === 'server')) fail('Missing --' + key)
    if (name === 'flow validate' && ((!flags.remote && (flags.server || flags.flow || flags.timeout)) || (flags.remote && !flags.flow)))
        fail('For server validation use --remote --flow ID.')
    const id = def.args[0] === 'ID' ? args[0] : flags.flow
    if (id !== undefined && !(useSession && name === 'project state') && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))
        fail('Use a flow UUID from Studio.')
    flags.output ??= 'text'
    if (!['text', 'json'].includes(flags.output) && !(flags.output === 'ndjson' && flags.stream))
        fail('Choose text or json, or ndjson with run --stream.')
    if (flags.timeout && (!/^[1-9]\d{0,4}$/.test(flags.timeout) || Number(flags.timeout) > 86400))
        fail('Timeout must be 1 to 86400 seconds.')
    if (flags['chat-id'] && !/^[\w.:-]{1,128}$/.test(flags['chat-id'])) fail('Invalid chat ID.')
    if (def.flags.includes('input') && Number('input' in flags) + Number('input-file' in flags) !== 1)
        fail('Provide either --input TEXT or --input-file FILE|- .')
    return { command: name, args, flags }
}

async function prompt(flags, signal, stdin) {
    let value = flags.input
    const path = flags['input-file']
    if (path) {
        const src = path === '-' ? stdin : createReadStream(path, { signal })
        const chunks = []
        let size = 0
        const stop = () => src.destroy()
        signal.addEventListener('abort', stop, { once: true })
        try {
            for await (const chunk of src) {
                size += Buffer.byteLength(chunk)
                if (size > 400000) fail('Input is too large.')
                chunks.push(Buffer.from(chunk))
            }
            value = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
        } catch (error) {
            if (error instanceof CliError) throw error
            throw new CliError('input_error', 'Could not read UTF-8 input.')
        } finally {
            signal.removeEventListener('abort', stop)
        }
    }
    if (typeof value !== 'string' || !value.trim() || value.length > 100000) fail('Input must be 1 to 100000 characters.')
    return value
}

async function offline(command, flags, version, args) {
    if (command.startsWith('project ')) return (await import('./project/index.js')).project({ command, flags, args, version })
    if (command.startsWith('flow ')) return localCanvas(command, flags, args)
    if (command === 'capabilities') return { version, commands: definitions }
    const guide = await readFile(new URL('../AGENTS.md', import.meta.url), 'utf8')
    if (!flags.out) return { guide }
    await writeExclusive(flags.out, guide)
    return { path: flags.out }
}

const malformed = () => {
    throw new CliError('invalid_response', 'The server returned an unexpected response.')
}
async function execute(ctx) {
    const { request, json, command, args } = ctx
    if (command === 'project pull') return (await import('./project/index.js')).project(ctx)
    if (command.startsWith('project ')) return (await import('./project/remoteProject.js')).remoteProject(ctx)
    if (command === 'doctor') {
        const ping = await request('/ping', { auth: false })
        if ((await ctx.text(ping)).trim() !== 'pong') malformed()
        const { version } = await json(await request('/version', { auth: false }))
        if (typeof version !== 'string' || !version) malformed()
        if (ctx.session) await readSession(ctx)
        else if ((await json(await request('/verify/apikey'))) !== 'OK') malformed()
        return { server: ctx.origin, version, ready: true, bearerVerified: true, resourceAccess: 'unknown' }
    }
    if (['flow pull', 'flow plan', 'flow validate', 'flow apply'].includes(command)) return remoteCanvas(ctx)
    if (['flow create', 'flow import', 'flow publish', 'deploy'].includes(command)) return releaseCommand(ctx)
    if (command === 'test') return anchorCommand(ctx)
    if (command === 'run') return runPrediction(ctx)
    if (command.startsWith('harness ')) return harnessCommand(ctx)
    const [id] = args
    if (command === 'flow inspect') {
        const row = await json(await request('/chatflows/' + id))
        if (row?.id !== id || typeof row.name !== 'string') malformed()
        const { name, type, isPublic, updatedDate } = row
        return { id, name, type, isPublic, updatedDate }
    }
    const history = await json(await request('/flow-versions/' + id))
    if (history?.enabled === false) throw new CliError('history_disabled', 'Version history is disabled.')
    if (history?.enabled !== true || !Array.isArray(history.versions) || history.lastError) malformed()
    const versions = history.versions.map(({ sha, date, kind, published }) => {
        if (typeof sha !== 'string' || !sha) malformed()
        return { sha, date, kind, published }
    })
    return { id, liveSha: history.liveSha ?? null, versions }
}

export async function developerMain(argv, io, version) {
    const env = io.env || process.env
    let key = env.CUTTLELY_API_KEY
    let session
    const out = io.out || console.info
    const err = io.err || console.error
    const controller = new AbortController()
    const interrupt = () => controller.abort()
    let timer
    let command = definitions.find((d) => d.name === argv.slice(0, d.name.split(' ').length).join(' '))?.name || argv[0]
    let format =
        argv.includes('--output=json') || argv.some((v, i) => v === '--output' && argv[i + 1] === 'json')
            ? 'json'
            : argv.includes('--output=ndjson') || argv.some((v, i) => v === '--output' && argv[i + 1] === 'ndjson')
            ? 'ndjson'
            : 'text'
    try {
        const parsed = parse(argv, !key)
        const { flags } = parsed
        command = parsed.command
        format = flags.output
        let data
        if (commands[command].local || (command === 'flow validate' && !flags.remote))
            data = await offline(command, flags, version, parsed.args)
        else {
            process.once('SIGINT', interrupt)
            timer = setTimeout(() => controller.abort('timeout'), Number(flags.timeout || 300) * 1000)
            const signal = controller.signal
            const sleep = (ms) => delay(ms, undefined, { signal })
            let server = flags.server ?? env.CUTTLELY_URL
            if (command === 'login' && key)
                fail('Unset CUTTLELY_API_KEY before signing in. An environment key takes precedence for project commands.')
            if (sessionCommand(command) || (!key && (command === 'doctor' || sessionProject(command)))) {
                session = await browserSession({
                    ...parsed,
                    io,
                    server,
                    err,
                    sleep,
                    remote: (token, origin = server) => createRemote({ server: origin, key: token, signal, sleep, fetch: io.fetch })
                })
                if (session.data) {
                    render({ ok: true, command, data: session.data }, format, out, key)
                    return 0
                }
                server = session.origin
                key = session.key
            }
            if (command === 'flow apply' && !server) fail('Select a server with --server or CUTTLELY_URL before applying a draft.')
            const remote = createRemote({ server: server ?? DEFAULT_SERVER, key, signal, sleep, fetch: io.fetch })
            const question =
                flags.input !== undefined || flags['input-file'] ? await prompt(flags, signal, io.stdin || process.stdin) : undefined
            signal.throwIfAborted()
            data = await execute({
                ...parsed,
                ...remote,
                session: Boolean(session),
                cleanupRemote: (signal) => createRemote({ server: remote.origin, key, signal, fetch: io.fetch }),
                signal,
                sleep,
                input: question,
                event: eventWriter(command, format, out, key)
            })
            signal.throwIfAborted()
        }
        render({ ok: true, command, data }, format, out, key)
        return 0
    } catch (error) {
        const cause =
            (session || command === 'whoami') && error?.code === 'authentication_failed'
                ? new CliError(
                      'authentication_failed',
                      'Session no longer valid. Run cuttlely logout, then cuttlely login --server URL.',
                      3
                  )
                : error
        return outputError({ command, cause, format, out, err, key, signal: controller.signal })
    } finally {
        clearTimeout(timer)
        process.removeListener('SIGINT', interrupt)
    }
}
