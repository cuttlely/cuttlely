import { writeExclusive } from '../canvas.js'
import { CliError } from '../remote.js'
import { baseDigest } from './diagnose.js'
import { load } from './index.js'
import { validateSecrets } from './safety.js'

const sections = ['ownerId', 'terms', 'metrics', 'joins', 'expectations']
const validChanges = (list) => Array.isArray(list) && list.every((section) => section === 'specialistScopes' || sections.includes(section))
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const scope = (item) =>
    typeof item?.specialistId === 'string' &&
    typeof item.connectionAlias === 'string' &&
    ['manual', 'inherit'].includes(item.mode) &&
    Array.isArray(item.relations) &&
    item.relations.every((name) => typeof name === 'string') &&
    Object.keys(item).length === 4
const revision = (n) => Number.isSafeInteger(n) && n >= 0
const unsafe = () => {
    throw new CliError(
        'invalid_contract',
        'Use the current private Harness export. Keep credentials and approval metadata out of the file.'
    )
}

function checkFile(definition) {
    const { version, specialistScopes, stateRevision, draftRevision, contract } = definition
    if (
        version !== 1 ||
        Object.keys(definition).length !== 9 ||
        !hash(definition.liveRevision) ||
        !(definition.draftHash === null || hash(definition.draftHash)) ||
        !revision(stateRevision) ||
        !revision(draftRevision) ||
        !Array.isArray(specialistScopes) ||
        !specialistScopes.every(scope)
    )
        unsafe()
    if (
        contract !== null &&
        (contract?.schemaVersion !== 1 ||
            Object.keys(contract).some((key) => key !== 'schemaVersion' && !sections.includes(key)) ||
            !['terms', 'metrics', 'joins'].every((key) => Array.isArray(contract[key])))
    )
        unsafe()
    if (validateSecrets(definition).length) unsafe()
}

export async function remoteContract(action, identity, flags, request) {
    const { server, kind, id } = identity
    if (action === 'contract-export') {
        const { version, liveRevision, draftHash, stateRevision, draftRevision, specialistScopes, contract } = await request('contract')
        const definition = { version, kind, id, liveRevision, draftHash, stateRevision, draftRevision, specialistScopes, contract }
        checkFile(definition)
        await writeExclusive(flags.out, JSON.stringify({ server, ...definition }, null, 2) + '\n')
        return { ...identity, path: flags.out, stateRevision, draftRevision }
    }
    const file = await load(flags.file)
    if (file?.server !== server || file.kind !== kind || file.id !== id || !file.contract) unsafe()
    const { server: origin, ...definition } = file
    checkFile(definition)
    const digest = baseDigest(definition)
    const apply = action === 'contract-apply'
    let narrowing = false
    if (apply) {
        const receipt = await load(flags.receipt)
        const data = receipt?.data
        if (
            receipt?.command !== 'project contract-diff' ||
            receipt.ok !== true ||
            data?.server !== origin ||
            data.id !== id ||
            data.kind !== kind ||
            data.baseDigest !== digest ||
            data.readOnly !== true ||
            data.draftRevision !== definition.draftRevision ||
            data.stateRevision !== definition.stateRevision ||
            data.liveRevision !== definition.liveRevision ||
            data.draftHash !== definition.draftHash ||
            !validChanges(data.changed) ||
            !data.changed.length
        )
            throw new CliError('invalid_receipt', 'Review contract-diff for this exact server, Harness and file before saving.')
        narrowing = data.changed.includes('specialistScopes')
    }
    const data = apply
        ? await request('contract/draft', { definition, expectDigest: digest }, 'PUT')
        : await request('contract/diff', { definition })
    if (
        (narrowing
            ? !hash(data.liveRevision) || data.liveRevision === definition.liveRevision
            : data.liveRevision !== definition.liveRevision) ||
        (narrowing ? !hash(data.draftHash) || data.draftHash === definition.draftHash : data.draftHash !== definition.draftHash) ||
        data.baseDigest !== digest ||
        data.stateRevision !== definition.stateRevision ||
        data.draftRevision !== definition.draftRevision + Number(apply) ||
        (apply ? data.liveChanged !== false : data.readOnly !== true || !validChanges(data.changed))
    )
        throw new CliError('invalid_response', 'Export the current draft and inspect it before retrying.')
    return {
        ...identity,
        liveRevision: data.liveRevision,
        draftHash: data.draftHash,
        stateRevision: data.stateRevision,
        draftRevision: data.draftRevision,
        baseDigest: digest,
        ...(apply ? { liveChanged: false } : { readOnly: true, changed: data.changed })
    }
}
