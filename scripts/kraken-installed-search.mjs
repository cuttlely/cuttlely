// Local operator diagnostic. Read metadata in the application's current snapshot.
// Never construct a provider, request or decrypt a credential, or select a draft.
import { isDeepStrictEqual } from 'node:util'
import { unboundNativeSerp } from './native-canvas-bindings.mjs'
import { withInstalledRoster } from './kraken-installed-store.mjs'
import { nativeCompatibilityGaps, nativeUpgradeReadiness } from '../packages/harness/runtime/native-prime.mjs'
import { installedSearchCredential, ownedSearchCredentialFields } from '../packages/harness/runtime/native-search-credential.mjs'
import { rosterFromFlow } from '../packages/harness/sync-from-flow.mjs'

const unavailable = () => new Error('Live publication unavailable')
const liveCanvas = 'SELECT id, name, "workspaceId", "flowData" FROM chat_flow WHERE id = ? AND "workspaceId" = ? AND name = ? AND type = ?'
const credential = 'SELECT "createdDate", "updatedDate" FROM credential WHERE id = ? AND "workspaceId" = ? AND "credentialName" = ?'

function metadataTime(value) {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value))
        return Date.parse(value.replace(' ', 'T') + 'Z')
    return value == null ? NaN : new Date(value).getTime()
}

async function inspectPublication(saved, read, upgrade) {
    const name = saved.name
    if (!saved.workspaceId || !saved.chatflowId || !saved.createdAt || !saved.updatedAt) throw unavailable()
    const flow = await read(liveCanvas, [saved.chatflowId, saved.workspaceId, name, 'HARNESS'])
    if (!flow) throw unavailable()
    const live = rosterFromFlow(
        { name, workspaceId: flow.workspaceId, chatflowId: flow.id, flowData: flow.flowData },
        { inheritSavedFields: false }
    )
    live.createdAt = saved.createdAt
    live.updatedAt = saved.updatedAt
    // Recompilation can differ when only one side of a publish was restored. In that
    // case report both grant sets and withhold every search attestation until resync.
    const synchronized =
        isDeepStrictEqual(saved.chief, JSON.parse(JSON.stringify(live.chief))) &&
        isDeepStrictEqual(saved.specialists, JSON.parse(JSON.stringify(live.specialists)))
    if (!synchronized) {
        const gaps = nativeCompatibilityGaps(live, { exportOnly: true })
        for (const old of nativeCompatibilityGaps(saved, { exportOnly: true })) {
            const current = gaps.find((item) => item.specialist === old.specialist)
            if (current) current.capabilities = [...new Set([...current.capabilities, ...old.capabilities])]
            else gaps.push(old)
        }
        return {
            team: name,
            scope: 'Live and named team grants',
            publication: 'out-of-sync',
            status: gaps.length ? 'requires-bundled-runtime' : 'needs-installation-check',
            search: [],
            gaps,
            guidance: 'Verify and synchronize the published roster before checking search credential bindings.'
        }
    }
    const search = []
    const projected = structuredClone(live)
    const unresolved = new Set()
    // A plain card with no provider key and no operator mapping cannot search on
    // either engine. Report the missing setup without recommending a runtime switch.
    const unconfigured = !process.env.SERPAPI_API_KEY && !process.env.CUTTLELY_NATIVE_SEARCH_CREDENTIALS
    let providerSetupRequired = false
    for (const [index, role] of live.specialists.entries()) {
        for (const [card, binding] of role.modules.entries()) {
            if (binding.nodeName !== 'serpAPI') continue
            const id = installedSearchCredential(saved, live, role, binding)
            const fields = id && ownedSearchCredentialFields(id, live.workspaceId)
            const row = fields && (await read(credential, [fields.id, fields.workspaceId, fields.credentialName]))
            if (!row) {
                if (unconfigured && unboundNativeSerp(binding)) {
                    providerSetupRequired = true
                    search.push({
                        specialist: role.name,
                        status: 'provider-not-configured',
                        guidance: 'Select a saved SerpAPI credential to enable search.'
                    })
                    continue
                }
                unresolved.add(role.name)
                search.push({
                    specialist: role.name,
                    status: id ? 'credential-not-verified-in-workspace' : 'no-current-publication-binding'
                })
                continue
            }
            const changed = metadataTime(row.updatedDate),
                created = metadataTime(row.createdDate),
                published = metadataTime(saved.updatedAt)
            search.push({
                specialist: role.name,
                status: 'workspace-owned-credential-record',
                selection: binding.credential ? 'saved-card' : 'operator-pin',
                credentialRecordChangedSincePublication: [changed, created, published].every(Number.isFinite)
                    ? changed > created && changed > published
                    : null
            })
            // Only the verified card clears its missing-binding gap. Every other grant and
            // every other card still goes through the normal strict graph preflight.
            projected.specialists[index].modules[card].credential = id
        }
    }
    const checkGrants = (rolePolicy) => {
        const gaps = nativeCompatibilityGaps(projected, {
            exportOnly: true,
            admitUnavailableTools: !upgrade && unconfigured,
            rolePolicy
        })
        for (const specialist of unresolved) {
            const role = gaps.find((item) => item.specialist === specialist)
            const reason = 'published workspace search credential is unresolved'
            if (role) role.capabilities.push(reason)
            else gaps.push({ specialist, capabilities: [reason] })
        }
        return gaps
    }
    const gaps = checkGrants('strict')
    const readiness = upgrade && nativeUpgradeReadiness(gaps, checkGrants('on-demand'))

    return {
        team: name,
        publication: 'live',
        ...readiness,
        credentialCheck: 'Record type and workspace ownership only. Provider validity is checked by a real signed run.',
        scope: 'Live published search credential metadata and strict graph grants',
        status: gaps.length
            ? 'requires-bundled-runtime'
            : providerSetupRequired
            ? 'needs-installation-check'
            : search.length
            ? 'ready-for-runtime-test'
            : 'no-published-search-card',
        search,
        gaps
    }
}

export function inspectInstalledSearch(name, { upgrade = false } = {}) {
    return withInstalledRoster(name, (saved, read) => inspectPublication(saved, read, upgrade))
}
