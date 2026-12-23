import { compileWithSettingUndo } from './side-store-postgres.mjs'
import { bindCanvasOwner } from './canvas-ownership.mjs'
import { normalizeEvidenceBytes } from './evidence-budget.mjs'
import { parsePinFirstRules } from './pin-first.mjs'
import { trustedOutputContracts } from './trusted-output.mjs'
import { SAVE_CALLERS, assertHarnessCaller } from './caller.mjs'
import { CHIEF_MODEL_REQUIRED, HarnessError } from './errors.mjs'
import { NODE_REF, inputNameOf, parseFlow, plainInputs } from './flow-graph.mjs'
import { credentialStampAsync } from './credential-store.mjs'
import { compileProfileCached, credentialIdsFor, profileDestinationConflicts, tryIdForFlow } from './profile.mjs'
import { specialistHandoffChars } from './context.mjs'
import { assertRosterLimits, assertSavedHarnessName, getHarness, playbookList, routingSummaryText, saveHarness } from './store.mjs'

export { assertSavedHarnessName }
import { toolCallingWarnings } from './tool-fallback.mjs'
import { SPECIALIST_PRESETS, presetName } from './presets.mjs'
import { assertPinnedQueryRoster } from './pinned-names.mjs'
import { specialistCapacityWaitSeconds } from './capacity-wait.mjs'
import { validateRunMode } from './run-mode.mjs'
import queryLabScope from './query-lab-scope.cjs'

function boolInput(value) {
    return value === true || value === 'true'
}

function isHarnessNode(node) {
    const name = node?.data?.name
    return node?.data?.category === 'Harness' || name === 'harnessChief' || name === 'harnessSpecialist'
}

function refNodeId(value) {
    return value.slice(2, value.length - '.data.instance}}'.length)
}

function nodeRefIds(value) {
    if (typeof value === 'string' && NODE_REF.test(value)) return [refNodeId(value)]
    if (Array.isArray(value) && value.length && value.every((item) => typeof item === 'string' && NODE_REF.test(item))) {
        return value.map(refNodeId)
    }
    return null
}

function listInputNames(componentNodes, nodeName) {
    const names = new Set()
    if (!componentNodes || !nodeName) return names
    let inputs
    try {
        inputs = componentNodes[nodeName]?.inputs
    } catch {
        return names
    }
    if (!Array.isArray(inputs)) return names
    for (const item of inputs) {
        if (item?.list && item.name) names.add(item.name)
    }
    return names
}

// seen is the path into this node, so a node shared by two branches is not a loop.
function bindingFromNode(node, flow, seen) {
    const data = node.data || {}
    const label = data.label || data.name || node.id
    if (seen.has(node.id)) {
        throw new HarnessError('bad_roster', `Wired inputs on harness "${flow.name}" form a loop at ${label}.`)
    }
    const nextSeen = new Set(seen)
    nextSeen.add(node.id)
    const rawInputs = data.inputs || {}
    const grouped = new Map()
    for (const edge of flow.edges || []) {
        if (edge.target !== node.id) continue
        const source = flow.byId[edge.source]
        if (!source || isHarnessNode(source)) continue
        if (source.data?.category === 'Chat Models' && isHarnessNode(node)) continue
        const inputName = inputNameOf(edge, source)
        if (!grouped.has(inputName)) grouped.set(inputName, [])
        grouped.get(inputName).push(source)
    }
    for (const [inputName, value] of Object.entries(rawInputs)) {
        const ids = nodeRefIds(value)
        if (!ids) continue
        const connected = new Set((grouped.get(inputName) || []).map((source) => source.id))
        if (ids.some((id) => !connected.has(id))) {
            throw new HarnessError('bad_roster', `${label} input ${inputName} points at a node that is not connected.`)
        }
    }
    const lists = listInputNames(flow.componentNodes, data.name)
    const upstream = {}
    for (const [inputName, sources] of grouped) {
        const bindings = sources.map((source) => bindingFromNode(source, flow, nextSeen))
        upstream[inputName] = lists.has(inputName) || bindings.length > 1 ? bindings : bindings[0]
    }
    return {
        nodeId: node.id,
        nodeName: data.name,
        label: data.label,
        description: data.description || '',
        category: data.category,
        inputs: plainInputs(rawInputs),
        outputs: data.outputs || {},
        ...(data.credential ? { credential: data.credential } : {}),
        ...(data.queryLabManaged?.version === 1
            ? {
                  queryLabScope: {
                      version: 1,
                      credentialUpdatedDate: String(data.queryLabManaged.credentialUpdatedDate || ''),
                      materializedFingerprint: String(data.queryLabManaged.materializedFingerprint || '')
                  }
              }
            : {}),
        ...(Object.keys(upstream).length ? { upstream } : {})
    }
}

function credentialSelected(node) {
    return typeof node?.data?.credential === 'string' && node.data.credential.trim() ? node.data.credential.trim() : ''
}

function modelBindingFromNode(node, flow, owner) {
    if (!node || node.data?.category !== 'Chat Models') return null
    const nodeName = node.data?.name
    const definition = nodeName ? flow.componentNodes?.[nodeName] : undefined
    const credentialDef = definition?.credential
    if (credentialDef && credentialDef.optional !== true && !credentialSelected(node)) {
        const label = node.data?.label || nodeName || 'chat model'
        throw new HarnessError(
            'missing_credential',
            `The ${label} chat model on ${owner} needs a credential. Select one on that node and save the harness.`
        )
    }
    return bindingFromNode(node, flow, new Set())
}

function connectedChatModels(nodeId, flow, owner) {
    let model = null
    let fallback = null
    for (const edge of flow.edges || []) {
        if (edge.target !== nodeId) continue
        const source = flow.byId[edge.source]
        const choice = modelBindingFromNode(source, flow, owner)
        if (!choice) continue
        const inputName = inputNameOf(edge, source)
        if (inputName === 'fallbackModel') fallback = choice
        else if (!model) model = choice
    }
    return { model, fallback }
}

function parseMaybeJson(value) {
    if (!value) return []
    if (Array.isArray(value)) return value
    if (typeof value === 'object') return [value]
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed : [parsed]
    } catch {
        return []
    }
}

// Only a wired node can receive a managed scope. Inline JSON is user supplied,
// including any purported queryLabScope or nested upstream bindings.
function assertNoInlineRemoteTool(binding) {
    if (!binding || typeof binding !== 'object') return
    if (queryLabScope.isRemoteQueryLabTool(binding.nodeName)) {
        throw new HarnessError('QL_SYNC_REQUIRED', 'Wire the connection to a specialist and apply its scope in Query Lab.')
    }
    for (const item of Object.values(binding.upstream || {})) {
        for (const child of Array.isArray(item) ? item : [item]) assertNoInlineRemoteTool(child)
    }
}

// An empty Live canvas is how a new incomplete harness waits as draft-only. It is not a roster and
// must not be written to a harness file. Cards without a Harness Prime or specialist are not a
// placeholder: they go through the roster checks so Publish is refused and prior Live stays unchanged.
// Unreadable JSON is not a placeholder either: the roster read reports it.
export function harnessCanvasIsPlaceholder(flowData) {
    let flow
    try {
        flow = parseFlow(flowData)
    } catch {
        return false
    }
    const nodes = Array.isArray(flow?.nodes) ? flow.nodes : []
    return nodes.length === 0
}

// An incomplete canvas can wait in its database row only while no runnable harness file exists.
// The graph still has to be readable so this path cannot retain arbitrary text as a canvas.
export function harnessCanvasCanWaitForRoster({ name, flowData }) {
    let flow
    try {
        flow = parseFlow(flowData)
    } catch {
        return false
    }
    if (!flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges)) return false
    try {
        return !getHarness(name)
    } catch {
        return false
    }
}

export function rosterFromFlow({ name, chatflowId, flowData, componentNodes, workspaceId }, { inheritSavedFields = true } = {}) {
    assertSavedHarnessName(name)
    const flow = parseFlow(flowData)
    const nodes = flow.nodes || []
    const edges = flow.edges || []
    queryLabScope.assertQueryLabScopeNormalForm(flow)
    const graph = {
        name,
        edges,
        byId: Object.fromEntries(nodes.map((node) => [node.id, node])),
        componentNodes
    }
    const chiefs = nodes.filter((node) => node.data?.name === 'harnessChief')
    const specialists = nodes.filter((node) => node.data?.name === 'harnessSpecialist')
    if (chiefs.length !== 1) {
        throw new HarnessError('bad_roster', `Harness "${name}" needs exactly one Harness Prime on the canvas.`)
    }
    if (specialists.length === 0) {
        throw new HarnessError('bad_roster', `Harness "${name}" needs at least one specialist on the canvas.`)
    }
    const byId = graph.byId
    const previous = inheritSavedFields ? getHarness(name) : null
    const chiefInputs = chiefs[0].data?.inputs || {}
    const mode = validateRunMode(name, chiefInputs.executionMode)
    const chiefModels = connectedChatModels(chiefs[0].id, graph, 'Harness Prime')
    if (!chiefModels.model) {
        throw new HarnessError('missing_model', CHIEF_MODEL_REQUIRED)
    }
    return {
        name,
        chatflowId: chatflowId || previous?.chatflowId,
        ...(workspaceId ? { workspaceId } : {}),
        description: previous?.description || '',
        credentials: previous?.credentials,
        chief: {
            instructions: chiefInputs.instructions || '',
            ...(mode === 'agent' ? { mode } : {}),
            ...(typeof chiefInputs.defaultSpecialist === 'string' && chiefInputs.defaultSpecialist.trim()
                ? { defaultSpecialist: chiefInputs.defaultSpecialist.trim() }
                : {}),
            model: chiefModels.model,
            ...(chiefModels.fallback ? { fallbackModel: chiefModels.fallback } : {})
        },
        specialists: specialists.map((specialist) => {
            const inputs = specialist.data?.inputs || {}
            const preset = presetName(inputs.preset)
            const specialistName = inputs.specialistName || inputs.name || (preset ? SPECIALIST_PRESETS[preset].name : '')
            if (!specialistName) {
                throw new HarnessError('bad_roster', `A specialist on harness "${name}" is missing a name.`)
            }
            const modules = []
            const mcpServers = []
            for (const edge of edges) {
                if (edge.target !== specialist.id) continue
                const source = byId[edge.source]
                if (!source || isHarnessNode(source)) continue
                if (source.data?.category === 'Chat Models') continue
                const binding = bindingFromNode(source, graph, new Set())
                if (source.data?.name === 'customMCP' || source.data?.category === 'Tools (MCP)') mcpServers.push(binding)
                else modules.push(binding)
            }
            for (const extra of parseMaybeJson(inputs.mcpServers)) {
                assertNoInlineRemoteTool(extra)
                mcpServers.push(extra)
            }
            for (const extra of parseMaybeJson(inputs.modules)) {
                assertNoInlineRemoteTool(extra)
                modules.push(extra)
            }
            const models = connectedChatModels(specialist.id, graph, `specialist "${specialistName}"`)
            return {
                name: specialistName,
                ...(preset ? { preset } : {}),
                instructions: inputs.instructions || '',
                ...(routingSummaryText(inputs.routingSummary) ? { summary: routingSummaryText(inputs.routingSummary) } : {}),
                ...(playbookList(inputs.playbooks).length ? { playbooks: playbookList(inputs.playbooks) } : {}),
                ...(boolInput(inputs.pinFirst) ? { pinFirst: true } : {}),
                ...(inputs.pinFirstRules ? { pinFirstRules: parsePinFirstRules(inputs.pinFirstRules) } : {}),
                ...(inputs.trustedOutputs ? { trustedOutputs: trustedOutputContracts(inputs.trustedOutputs) } : {}),
                ...(inputs.trustedOutputPolicy ? { trustedOutputPolicy: inputs.trustedOutputPolicy } : {}),
                ...(boolInput(inputs.trustedInterpretation) ? { trustedInterpretation: true } : {}),
                ...(inputs.trustedInterpretationPaths ? { trustedInterpretationPaths: inputs.trustedInterpretationPaths } : {}),
                ...(normalizeEvidenceBytes(inputs.evidenceBytes) != null
                    ? { evidenceBytes: normalizeEvidenceBytes(inputs.evidenceBytes) }
                    : {}),
                ...(boolInput(inputs.answerDirect) ? { answerDirect: true } : {}),
                ...(specialistCapacityWaitSeconds(inputs.capacityWaitSeconds)
                    ? { capacityWaitSeconds: specialistCapacityWaitSeconds(inputs.capacityWaitSeconds) }
                    : {}),
                ...(specialistHandoffChars(inputs.handoffChars) ? { handoffChars: specialistHandoffChars(inputs.handoffChars) } : {}),
                ...(models.model ? { model: models.model } : {}),
                ...(models.fallback ? { fallbackModel: models.fallback } : {}),
                modules,
                mcpServers,
                shell: boolInput(inputs.enableShell),
                browser: boolInput(inputs.enableBrowser),
                codeExecution: boolInput(inputs.enableCodeExecution) || Boolean(preset && SPECIALIST_PRESETS[preset].codeExecution),
                fileAccess: boolInput(inputs.enableFileAccess) || Boolean(preset && SPECIALIST_PRESETS[preset].fileAccess)
            }
        })
    }
}

// Only call this with the database-selected canvas and its authenticated Try owner.
export function rosterForCanvasRun(args, { published, tryOwner, livePrediction, draftAuthority } = {}) {
    const roster = rosterFromFlow(args, { inheritSavedFields: false })
    if (tryOwner) {
        roster.tryOwner = tryOwner
        roster.tryId = tryIdForFlow(roster.chatflowId, tryOwner)
    }
    return bindCanvasOwner(roster, published === true, livePrediction === true, draftAuthority)
}

// A draft save checks only the record limits. A draft may still lack a model, a name or a wire that a full
// save needs, so this reads each specialist's directly wired nodes and nothing else.
export function assertFlowLimits({ name, flowData }, options = {}) {
    const flow = parseFlow(flowData)
    queryLabScope.assertQueryLabScopeNormalForm(flow, options)
    const nodes = flow?.nodes || []
    const edges = flow?.edges || []
    const byId = Object.fromEntries(nodes.map((node) => [node?.id, node]))
    const specialists = nodes
        .filter((node) => node?.data?.name === 'harnessSpecialist')
        .map((specialist) => {
            const inputs = specialist.data?.inputs || {}
            const bindings = edges
                .filter((edge) => edge?.target === specialist.id)
                .map((edge) => byId[edge.source])
                .filter((source) => source && !isHarnessNode(source))
                .map((source) => ({
                    nodeName: source.data?.name,
                    label: source.data?.label,
                    inputs: plainInputs(source.data?.inputs || {})
                }))
            return {
                name: inputs.specialistName || inputs.name || specialist.data?.label || specialist.id,
                modules: parseMaybeJson(inputs.modules),
                ...(inputs.trustedOutputs ? { trustedOutputs: inputs.trustedOutputs } : {}),
                ...(inputs.trustedOutputPolicy ? { trustedOutputPolicy: inputs.trustedOutputPolicy } : {}),
                ...(boolInput(inputs.trustedInterpretation) ? { trustedInterpretation: true } : {}),
                ...(inputs.trustedInterpretationPaths ? { trustedInterpretationPaths: inputs.trustedInterpretationPaths } : {}),
                ...(normalizeEvidenceBytes(inputs.evidenceBytes) != null
                    ? { evidenceBytes: normalizeEvidenceBytes(inputs.evidenceBytes) }
                    : {}),
                mcpServers: [...bindings, ...parseMaybeJson(inputs.mcpServers)]
            }
        })
    assertRosterLimits({ name, specialists })
}

// A save names who made it, a person or an API key. A key writes only a harness on its own list.
export async function syncHarnessFromFlow(args, onRecordSaved) {
    assertHarnessCaller(args?.name, args?.caller, { allow: SAVE_CALLERS })
    const createOnly = args?.createOnly === true
    const roster = rosterFromFlow(args, { inheritSavedFields: !createOnly })
    assertPinnedQueryRoster(roster)
    // Stamp first, then the existing no-await window through the conflict check, save and compile.
    const stamp = await credentialStampAsync(credentialIdsFor(roster))
    // Checked with no await before the save and compile: a roster that would compile into another harness's profile
    // is refused before the record is written, so a refused update leaves the saved harness as it was.
    const taken = profileDestinationConflicts(roster)
    if (taken.length) {
        throw new HarnessError(
            'name_taken',
            `Harness "${roster.name}" was not saved: ${taken
                .map((entry) => `profiles/${entry}`)
                .join(', ')} belongs to another harness. Rename the harness or the specialist.`
        )
    }
    const saved = saveHarness(roster, { overwrite: !createOnly })
    // A transactional caller may need to restore this exact write if compile or SQL commit fails.
    const compile = () => compileProfileCached(saved, { credentialStamp: stamp })
    if (createOnly && typeof onRecordSaved === 'function') {
        compileWithSettingUndo(compile, (restore) => onRecordSaved(JSON.stringify(saved, null, 2), restore))
    } else {
        if (typeof onRecordSaved === 'function') onRecordSaved(JSON.stringify(saved, null, 2))
        compile()
    }
    if (!args?.componentNodes && !args?.loadNode && !args?.flowOptions) return saved
    let warnings = []
    try {
        warnings = await toolCallingWarnings(saved, {
            componentNodes: args.componentNodes,
            loadNode: args.loadNode,
            flowOptions: args.flowOptions || {}
        })
    } catch (error) {
        warnings = [String(error?.message || error || 'The chat model failed to initialize.')]
    }
    for (const warning of warnings) console.warn(`[harness] ${warning}`)
    return warnings.length ? { ...saved, warnings } : saved
}
