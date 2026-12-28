jest.mock('@/api/flowVersions', () => ({
    __esModule: true,
    default: { getGithub: jest.fn(), listIncoming: jest.fn(), syncGithub: jest.fn(), getGithubReviewFile: jest.fn() }
}))
jest.mock('@/api/credentials', () => ({ __esModule: true, default: { getCredentialsByName: jest.fn() } }))

import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import flowVersionsApi from '@/api/flowVersions'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import { repairListBody, SAVED_REPAIR_ROWS } from '@/utils/githubSync'
import GithubCard, { repoPickAfterLoad } from './GithubCard'

const wrap = (status, extra) =>
    renderToStaticMarkup(
        createElement(
            MemoryRouter,
            null,
            createElement(ThemeProvider, { theme: createTheme() }, createElement(GithubCard, { initialStatus: status, ...extra }))
        )
    )

const chain = [
    { name: 'Dev', branch: 'main', server: 'dev' },
    { name: 'Staging', branch: 'staging', server: 'staging' },
    { name: 'Prod', branch: 'prod', server: 'prod' }
]

const status = (extra) => ({
    enabled: true,
    connected: true,
    role: 'read',
    state: 'up-to-date',
    environment: 'prod',
    repo: 'acme/flows',
    url: 'https://github.com/acme/flows',
    credential: { id: 'c1', name: 'GitHub' },
    lastCheckedAt: '2026-10-08T11:58:00Z',
    message: '',
    ...extra
})

describe('GithubCard environment names', () => {
    test('a two-environment Prod server still names Dev', () => {
        const html = wrap(
            status({
                environments: [
                    { name: 'dev', branch: 'main', server: 'dev' },
                    { name: 'prod', branch: 'main', server: 'prod' }
                ]
            })
        )
        expect(html).toContain('Get new versions from your Dev server through your GitHub repository.')
        expect(html).toContain('Looked for new versions from Dev')
    })

    test('a three-environment Prod server names the previous environment', () => {
        const html = wrap(status({ environments: chain }))
        expect(html).toContain('Get new versions from your Staging server through your GitHub repository.')
        expect(html).toContain('Looked for new versions from Staging')
        expect(html).not.toContain('from your Dev server')
        expect(html).not.toContain('from Dev')
    })

    test('a reader waiting for its first real version shows a waiting state', () => {
        const html = wrap(
            status({
                state: 'waiting',
                lastCheckedAt: null,
                incomingVersion: null,
                message: 'Looking for new versions from Dev soon.'
            })
        )
        expect(html).toContain('Syncing soon')
        expect(html).toContain('Waiting for the first version from Dev')
        expect(html).not.toContain('New versions sync in a moment')
        expect(html).not.toContain('Looking for new versions from Dev')
        expect(html).not.toContain('Needs attention')
        expect(html).not.toContain('Connect the repository your Dev server copies to')
    })

    test('before connect, a three-environment Prod server names the previous environment', () => {
        const html = wrap(
            status({
                connected: false,
                role: 'read',
                promotes: true,
                environment: 'prod',
                environments: chain,
                state: 'not-connected',
                message: 'Not connected. Connect the repository Staging copies to, to see its new versions here.'
            })
        )
        expect(html).toContain('your Staging server copies to')
        expect(html).not.toContain('your Dev server')
    })

    test('a two-entry list that is not Dev and Prod uses those server identities', () => {
        const html = wrap(
            status({
                role: 'copy',
                environment: 'qa',
                environments: [
                    { name: 'QA', branch: 'qa', server: 'qa' },
                    { name: 'Live', branch: 'live', server: 'live' }
                ]
            })
        )
        expect(html).toContain('value="qa"')
        expect(html).toContain('value="live"')
        expect(html).not.toContain('value="dev"')
        expect(html).not.toContain('value="prod"')
    })

    test('an unset environment on a named list asks for a choice and does not say versions are waiting', () => {
        const html = wrap(
            status({
                role: 'copy',
                environment: null,
                state: 'stopped',
                waiting: null,
                message: "Pick this server's environment. Nothing is copied until you do.",
                environments: chain
            })
        )
        expect(html).toContain('Pick this server')
        expect(html).not.toContain('waiting to be copied')
        expect(html).toContain('value="dev"')
        expect(html).toContain('value="staging"')
        expect(html).toContain('value="prod"')
    })

    test('an unreadable environment list can be saved again and does not describe Dev and Prod', () => {
        const html = wrap(
            status({
                connected: true,
                role: 'copy',
                environment: null,
                environments: [],
                state: 'stopped',
                message: 'The environment list could not be read. Save it again.'
            })
        )
        expect(html).toContain('The environment list could not be read. Save it again.')
        expect(html).toContain('data-testid="environment-repair"')
        expect(html).toContain('Which row is this server')
        expect(html).toContain('Save the list')
        expect(html).toContain('disabled')
        expect(html).toContain('value="dev"')
        expect(html).toContain('value="prod"')
        expect(html).not.toContain('value="Dev"')
        expect(html).not.toContain('Dev copies its published versions to GitHub')
        expect(html).not.toContain('>Not set<')
        expect(repairListBody(SAVED_REPAIR_ROWS, 'prod')).toEqual({
            environment: 'prod',
            environments: [
                { name: 'dev', branch: 'main', server: 'dev' },
                { name: 'prod', branch: 'main', server: 'prod' }
            ]
        })
    })

    test('a corrupt GitHub connection keeps the saved list and the disconnect guidance', () => {
        const html = wrap(
            status({
                connected: false,
                role: 'copy',
                environment: 'dev',
                environments: chain,
                state: 'stopped',
                code: 'CONNECTION_UNREADABLE',
                message: 'The saved GitHub connection could not be read. Disconnect and connect again.'
            })
        )
        expect(html).toContain('The saved GitHub connection could not be read. Disconnect and connect again.')
        expect(html).toContain('value="dev"')
        expect(html).toContain('value="staging"')
        expect(html).toContain('value="prod"')
        expect(html).toContain('Dev copies its published versions')
        expect(html).not.toContain('data-testid="environment-repair"')
        expect(html).not.toContain('The environment list could not be read')
        expect(html).not.toContain('Save the list')
    })

    test('a saved pair repair and a three-environment repair include the chosen server', () => {
        expect(repairListBody(SAVED_REPAIR_ROWS, 'dev')).toEqual({
            environment: 'dev',
            environments: SAVED_REPAIR_ROWS
        })
        const three = [
            { name: 'Dev', branch: 'main', server: 'dev' },
            { name: 'Staging', branch: 'staging', server: 'staging' },
            { name: 'Prod', branch: 'prod', server: 'prod' }
        ]
        expect(repairListBody(three, 'prod')).toEqual({ environment: 'prod', environments: three })
        expect(repairListBody(three, 'staging').environment).toBe('staging')
        expect(repairListBody(three, null).error).toBe('Pick which row is this server.')
    })

    test('the sign-in step offers a GitHub host and keeps github.com as the default', () => {
        const html = wrap(status({ connected: false, role: 'copy', state: 'not-connected', environment: null, url: null }), {
            initialStep: 'token'
        })
        expect(html).toContain('data-testid="github-host"')
        expect(html).toContain('value="github.com"')
        expect(html).toContain('github.com is the default')
        expect(html).toContain('https://github.com/settings/personal-access-tokens/new')
    })

    test('a connected enterprise host is named on the card', () => {
        const html = wrap(
            status({
                host: 'github.example.com',
                url: 'https://github.example.com/acme/flows',
                role: 'copy',
                environment: null
            })
        )
        expect(html).toContain('github.example.com')
        expect(html).toContain('https://github.example.com/acme/flows')
    })

    test('loadRepos leaves a middle environment with nothing picked', () => {
        const empty = [{ repo: 'acme/empty', private: true, empty: true }]
        expect(repoPickAfterLoad(empty, true)).toBe('')
        expect(repoPickAfterLoad([], true)).toBe('')
        expect(repoPickAfterLoad(empty, false)).toBe('acme/empty')
        expect(repoPickAfterLoad([], false)).toBe('__new_repo__')
    })

    test('connect follows the previous environment for Dev, Staging and Prod', () => {
        const base = {
            connected: false,
            state: 'not-connected',
            environments: chain,
            message: ''
        }
        const dev = wrap(status({ ...base, role: 'copy', promotes: false, environment: 'dev' }), { initialStep: 'repo' })
        expect(dev).toContain('Pick a repository, or make a new private one')
        expect(dev).toContain('Cuttlely never overwrites GitHub')
        expect(dev).toContain('Make a new private repository')
        expect(dev).toContain('Dev copies its published versions')
        expect(dev).toContain('Staging reads Dev and copies what it publishes')

        const staging = wrap(status({ ...base, role: 'copy', promotes: true, environment: 'staging' }), { initialStep: 'repo' })
        expect(staging).toContain('your Dev server copies to')
        expect(staging).not.toContain('Make a new private repository')
        expect(staging).not.toContain('Pick a repository, or make a new private one')
        expect(staging).not.toContain('Cuttlely never overwrites GitHub')

        const prod = wrap(status({ ...base, role: 'read', promotes: true, environment: 'prod' }), { initialStep: 'repo' })
        expect(prod).toContain('your Staging server copies to')
        expect(prod).not.toContain('Make a new private repository')
        expect(prod).not.toContain('your Dev server')
    })

    test('the environment hint and the disconnect line follow a two- and three-environment list', () => {
        const pair = wrap(
            status({
                connected: true,
                role: 'copy',
                environment: 'dev',
                environments: [
                    { name: 'dev', branch: 'main', server: 'dev' },
                    { name: 'prod', branch: 'main', server: 'prod' }
                ]
            })
        )
        expect(pair).toContain('Dev copies its published versions to GitHub. Prod reads them from there')
        expect(pair).toContain('Prod reads Dev')
        expect(pair).toContain('Disconnect GitHub before changing what this server reads or copies')
        expect(pair).not.toContain('To switch between Dev and Prod')

        const three = wrap(status({ connected: true, role: 'copy', promotes: true, environment: 'staging', environments: chain }))
        expect(three).toContain('Staging reads Dev and copies what it publishes')
        expect(three).toContain('Prod reads Staging')
        expect(three).toContain('Staging reads Dev, and Prod reads Staging')
        expect(three).toContain('Disconnect GitHub before changing what this server reads or copies')
    })
})

test('review lists both actions only for a stopped copy and avoids duplicate error text', () => {
    const recovery = {
        reviewId: 'review',
        remote: 'abc12345',
        local: 'def12345',
        restore: ['flows/one/edges.json'],
        keepDeleted: ['flows/two/flow.json']
    }
    const stopped = status({ role: 'copy', state: 'stopped', message: 'Missing a copied path' })
    expect(wrap(stopped).split(stopped.message)).toHaveLength(2)
    const html = wrap({ ...stopped, recovery })
    expect(html).toContain('Review missing files (2)')
    expect(html).toContain(recovery.restore[0])
    expect(html).toContain(recovery.keepDeleted[0])
    expect(html).toContain('Approve and resume copying')
    expect(html).not.toContain(stopped.message)
    expect(wrap({ ...stopped, recovery, role: 'read' })).not.toContain('Approve and resume copying')
})

const replacement = {
    file: 'flows/one/nodes/analyst.json',
    reason: 'not-owned',
    modeOnly: false,
    unchanged: false,
    versions: 2,
    github: { sha: 'a', mode: '100644' },
    server: { sha: 'b', mode: '100644' }
}
const reviewStatus = (extra = {}) =>
    status({
        role: 'copy',
        state: 'stopped',
        message: 'GitHub copy paused for review',
        recovery: {
            reviewId: 'a'.repeat(64),
            remote: 'abc12345',
            local: 'def12345',
            restore: [],
            keepDeleted: [],
            replace: [replacement],
            remove: []
        },
        ...extra
    })

test('replacement and removal groups show final outcomes, reason labels and publisher guidance', () => {
    const current = reviewStatus()
    current.recovery.remove = [{ ...replacement, file: 'flows/two/edges.json', reason: 'changed-on-github', server: null, versions: 1 }]
    current.recovery.replace.push({ ...replacement, file: 'flows/three/layout.json', modeOnly: true, unchanged: true })
    const html = wrap(current)
    expect(html).toContain('GitHub has version files this copy would change')
    expect(html).toContain('Review version file changes (3)')
    expect(html).toContain('Replace on GitHub with this server&#x27;s version')
    expect(html).toContain('Remove from GitHub')
    expect(html).toContain('Not written by this server')
    expect(html).toContain('Changed on GitHub since this server&#x27;s copy')
    expect(html).toContain('File mode only')
    expect(html).toContain('Changed by 2 queued versions. The result after the last one is shown.')
    expect(html).toContain('Ends with the content GitHub has now. This server becomes the file&#x27;s publisher.')
    expect(html).toContain('cannot resume it')
    expect(html).not.toContain('ask for the same review')
    expect(html).toContain(`/blob/abc12345/${replacement.file}`)
    expect(html.match(/GitHub copy paused for review/g)).toHaveLength(1)
    expect(html).toMatch(/<details[^>]*>/)
    expect(html).not.toMatch(/<details[^>]* open/)
    expect(html.indexOf('Approve and resume copying')).toBeGreaterThan(html.indexOf('<details'))
    expect(html.indexOf('Approve and resume copying')).toBeLessThan(html.indexOf('</details>'))
})

const namedButton = (renderer, name) => renderer.root.findAll((node) => node.type === 'button' && node.children.includes(name))[0]
const renderedText = (renderer) =>
    renderer.root
        .findAll((node) => typeof node.children?.[0] === 'string')
        .map((node) => node.children.filter((child) => typeof child === 'string').join(''))
        .join('\n')

async function mountReview(current) {
    flowVersionsApi.getGithub.mockResolvedValue({ data: current })
    let renderer
    await act(async () => {
        renderer = TestRenderer.create(
            createElement(
                MemoryRouter,
                null,
                createElement(ThemeProvider, { theme: createTheme() }, createElement(GithubCard, { initialStatus: current }))
            )
        )
    })
    return renderer
}

describe('GitHub review interactions', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(console, 'error').mockImplementation((...args) => {
            const message = args.map(String).join(' ')
            if (
                !message.includes('Function components cannot be given refs') &&
                !message.includes('Detected multiple renderers concurrently rendering the same context provider')
            )
                throw new Error(message)
        })
    })
    afterEach(() => console.error.mockRestore())

    test.each(['replace', 'remove', 'missing', 'legacy'])('approval acknowledges only rendered overwrites (%s)', async (kind) => {
        const current = reviewStatus()
        if (kind === 'remove') {
            current.recovery.replace = []
            current.recovery.remove = [{ ...replacement, server: null }]
        }
        if (kind === 'missing' || kind === 'legacy') {
            current.recovery.replace = []
            current.recovery.restore = ['flows/one/edges.json']
            if (kind === 'legacy') {
                delete current.recovery.replace
                delete current.recovery.remove
            }
        }
        const next = reviewStatus({ message: 'New review after approval' })
        next.recovery.reviewId = 'b'.repeat(64)
        flowVersionsApi.syncGithub.mockResolvedValue({ data: next })
        const renderer = await mountReview(current)
        const approve = namedButton(renderer, 'Approve and resume copying')
        let parent = approve.parent
        while (parent && parent.type !== 'details') parent = parent.parent
        expect(parent).toBeTruthy()
        expect(parent.props.open).not.toBe(true)
        await act(async () => approve.props.onClick())
        expect(flowVersionsApi.syncGithub).toHaveBeenCalledWith(current.recovery.reviewId, ['replace', 'remove'].includes(kind))
        expect(renderedText(renderer)).toContain('New review after approval')
        await act(async () => renderer.unmount())
    })

    test('Try again supplies no approval', async () => {
        const current = reviewStatus()
        flowVersionsApi.syncGithub.mockResolvedValue({ data: current })
        const renderer = await mountReview(current)
        const retry = renderer.root.findAll(
            (node) => node.type === 'button' && node.children.some((child) => typeof child === 'string' && /try again/i.test(child))
        )[0]
        await act(async () => retry.props.onClick())
        expect(flowVersionsApi.syncGithub).toHaveBeenCalledWith(undefined, undefined)
        await act(async () => renderer.unmount())
    })

    test('409 reload message is shown and status is reloaded', async () => {
        const current = reviewStatus()
        const message =
            'This review replaces or removes version files on GitHub. Reload this page to review those changes, then approve. Nothing was changed on GitHub.'
        flowVersionsApi.syncGithub.mockRejectedValue({ response: { status: 409, data: { message } } })
        const renderer = await mountReview(current)
        const before = flowVersionsApi.getGithub.mock.calls.length
        await act(async () => namedButton(renderer, 'Approve and resume copying').props.onClick())
        expect(renderedText(renderer)).toContain(message)
        expect(flowVersionsApi.getGithub.mock.calls.length).toBeGreaterThan(before)
        expect(namedButton(renderer, 'Approve and resume copying')).toBeTruthy()
        await act(async () => renderer.unmount())
    })

    test.each(['text', 'binary', 'large', 'removed'])('Compare renders two labelled text blocks (%s)', async (kind) => {
        const current = reviewStatus()
        const text = '<script>synthetic</script>'
        const github = { text, binary: kind === 'binary', truncated: kind === 'large' }
        flowVersionsApi.getGithubReviewFile.mockResolvedValue({
            data: {
                file: replacement.file,
                github,
                server: kind === 'removed' ? null : { text: 'Final queued version', binary: false, truncated: false }
            }
        })
        const renderer = await mountReview(current)
        await act(async () => namedButton(renderer, 'Compare').props.onClick())
        expect(flowVersionsApi.getGithubReviewFile).toHaveBeenCalledWith(current.recovery.reviewId, replacement.file)
        const blocks = renderer.root.findAllByType('pre')
        expect(blocks).toHaveLength(2)
        expect(renderedText(renderer)).toContain('On GitHub')
        expect(renderedText(renderer)).toContain('On this server')
        expect(blocks[0].children).toEqual([kind === 'binary' ? 'Not text' : kind === 'large' ? 'Too large to show' : text])
        expect(renderer.root.findAllByType('script')).toHaveLength(0)
        expect(blocks[1].children).toEqual([kind === 'removed' ? 'Removed' : 'Final queued version'])
        await act(async () => renderer.unmount())
    })
})
