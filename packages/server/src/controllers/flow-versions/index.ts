import { assertPublishedFlow } from '../../utils/unpublishedFlow'
import { NextFunction, Request, Response } from 'express'
import { accessContext, checkAccessKeyRoutePermissions, completeAccessKeyAdmission } from '../../services/accessKeys/authorization'
import { StatusCodes } from 'http-status-codes'
import { AppError } from '../../errors/appError'
import { ChatFlow } from '../../database/entities/ChatFlow'
import chatflowsService, { validateReferencedHarnesses } from '../../services/chatflows'
import { actorFromUser } from '../../services/flow-versions/author'
import flowVersionsService from '../../services/flow-versions'
import flowDraftsService, { redactDraftStatus } from '../../services/flow-drafts'
import { assertHarnessDraftLimits } from '../../services/flow-drafts/harnessLimits'
import { GithubError } from '../../services/flow-versions/github'
import { hasAnyPermission } from '../../identity/rbac'
import { harnessCallerFor, assertCallerMayUseHarnesses, canvasHarnessNames } from '../../services/harnesses/apiAccess'
import { missingCredentialsMessage } from './message'

export { missingCredentialsMessage }

const SHA = /^[0-9a-f]{7,40}$/

// The flow must be in the caller's active workspace. History for any other flow is a 404.
async function flowFor(req: Request) {
    const workspaceId = req.user?.activeWorkspaceId
    if (!workspaceId) throw new AppError(StatusCodes.NOT_FOUND, 'Workspace not found.')
    return chatflowsService.getChatflowByIdForWorkspace(req.params.chatflowId, workspaceId)
}

function shaParam(req: Request): string {
    const sha = String(req.params.sha || '')
    if (!SHA.test(sha)) throw new AppError(StatusCodes.BAD_REQUEST, 'A version id is 7 to 40 lowercase hex characters.')
    return sha
}

const getStatus = async (_req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json({ enabled: flowVersionsService.isVersioningEnabled() })
    } catch (error) {
        next(error)
    }
}

const listVersions = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const flow = await flowFor(req)
        const list = await flowVersionsService.listVersions(flow.id)
        // The version that is Live now, and the last Publish or Roll back. Versions put Live by Publish or
        // Roll back carry published: true.
        const liveSha = list.enabled ? await flowVersionsService.liveVersionSha(flow, list.versions) : null
        const { lastPublished } = await flowDraftsService.getDraftStatus(flow)
        return res.json({ ...list, liveSha, lastPublished })
    } catch (error) {
        next(error)
    }
}

const getVersion = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const sha = shaParam(req)
        const flow = await flowFor(req)
        const version = await flowVersionsService.getVersion(flow, sha)
        if (!version) throw new AppError(StatusCodes.NOT_FOUND, `Version ${sha} was not found for this flow.`)
        return res.json(version)
    } catch (error) {
        next(error)
    }
}

const diffVersion = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const sha = shaParam(req)
        const against = typeof req.query.against === 'string' && req.query.against ? req.query.against : 'previous'
        if (against !== 'previous' && against !== 'current' && !SHA.test(against)) {
            throw new AppError(StatusCodes.BAD_REQUEST, 'against is previous, current, or a version id.')
        }
        const flow = await flowFor(req)
        const diff = await flowVersionsService.diffVersion(flow, sha, against)
        if (!diff) throw new AppError(StatusCodes.NOT_FOUND, `Version ${sha} was not found for this flow.`)
        return res.json(diff)
    } catch (error) {
        next(error)
    }
}

// The permission that changes a flow of this type. The route lets in either chatflow or agentflow
// editors, so the type of the flow (and of the version, when restore changes it) is checked here.
function updatePermissionFor(type?: string | null): string {
    if (type === 'AGENTFLOW' || type === 'MULTIAGENT') return 'agentflows:update'
    if (type === 'ASSISTANT') return 'assistants:update'
    return 'chatflows:update'
}

export interface LiveRecord {
    kind: 'restore' | 'rollback' | 'promote'
    // "Restored", "Rolled back Live to" or "Promoted from Dev", for the history title.
    verb: string
    // Promote: the title of the version on Dev (it is not in this server's history) and its full id.
    title?: string
    promotedFrom?: string
    // Managed Query Lab Live writes compare this token under the chatflow lock.
    expectedLiveUpdatedDate?: string
}

export interface LiveResult {
    // The response body.
    body: Record<string, any>
    // The saved flow, or null when the version matched Live and nothing was saved.
    chatflow: any | null
    // The new history version, or null.
    sha: string | null
}

// Loads a version of the flow and checks the caller may put it in place: they need the update permission
// for the flow's type, and for the version's type when it differs.
async function versionFor(req: Request, flow: ChatFlow, sha: string) {
    if (!flowVersionsService.isVersioningEnabled()) {
        throw new AppError(StatusCodes.CONFLICT, 'Version history is off on this server.')
    }
    const version = await flowVersionsService.getVersion(flow, sha)
    if (!version) throw new AppError(StatusCodes.NOT_FOUND, `Version ${sha} was not found for this flow.`)
    const allowed =
        (await hasAnyPermission(req, updatePermissionFor(flow.type))) &&
        (!version.type || (await hasAnyPermission(req, updatePermissionFor(version.type))))
    if (!allowed) {
        throw new AppError(StatusCodes.FORBIDDEN, 'You do not have permission to change this type of flow.')
    }
    await checkAccessKeyRoutePermissions(req, [updatePermissionFor(flow.type)])
    if (version.type) await checkAccessKeyRoutePermissions(req, [updatePermissionFor(version.type)])
    return version
}

// Unchanged is decided from the content: same canvas, same name, same type, same category, and no live secret
// where the version holds a hidden-secret placeholder. The version brings its category back too (Restore, Roll back
// and Promote alike), so a version that only differs in category still counts as a change.
async function matchesLive(flow: ChatFlow, sha: string, version: any): Promise<boolean> {
    const diff = await flowVersionsService.diffVersion(flow, sha, 'current')
    const typeChanged = Boolean(version.type && version.type !== flow.type)
    const categoryChanged = (version.category ?? '') !== String(flow.category || '')
    const hiddenChanged = flowVersionsService.hiddenInputsDiffer(flow.flowData, version.flowData, version.hiddenSecrets || [])
    return Boolean(diff && !flowVersionsService.hasChanges(diff) && !typeChanged && !categoryChanged && !hiddenChanged)
}

// A harness version that a save would refuse for its Rules is refused before anything changes, and the
// refusal names what to do instead of asking to shorten a version that cannot be edited.
async function assertRestorable(
    flow: ChatFlow,
    version: any,
    kind: LiveRecord['kind'] | 'restoreDraft',
    unchanged: () => Promise<boolean>
) {
    if ((version.type || flow.type) !== 'HARNESS') return
    await assertHarnessDraftLimits(version.name || flow.name || '', version.flowData, kind, await unchanged())
}

function credentialNotes(version: any) {
    return {
        missingCredentials: version.missingCredentials,
        ambiguousCredentials: version.ambiguousCredentials || [],
        hiddenSecrets: version.hiddenSecrets || []
    }
}

// Puts a saved version back as the flow's Live canvas through the normal update path, so the harness
// sync, validation, and file handling all run. History gains a new "Restored" (or "Rolled back") version;
// nothing is erased, so it can be undone the same way. Used by Restore and by Roll back Live.
export async function putVersionLive(req: Request, flow: ChatFlow, sha: string, record: LiveRecord): Promise<LiveResult> {
    assertPublishedFlow(flow)
    const workspaceId = req.user?.activeWorkspaceId
    const orgId = req.user?.activeOrganizationId
    if (!workspaceId || !orgId) throw new AppError(StatusCodes.NOT_FOUND, 'Workspace not found.')
    const version = await versionFor(req, flow, sha)
    // Promote never puts a version Live without every credential it uses: it would fail for real users.
    if (record.kind === 'promote' && version.missingCredentials.length) {
        throw new AppError(StatusCodes.CONFLICT, missingCredentialsMessage(version.missingCredentials))
    }

    const unchanged = await matchesLive(flow, sha, version)
    await assertRestorable(flow, version, record.kind, async () => unchanged)
    if (accessContext(req)?.routeAdmission) {
        const caller = await harnessCallerFor(req)
        assertCallerMayUseHarnesses(caller, canvasHarnessNames({ ...version }, flow))
        await validateReferencedHarnesses({ ...flow, flowData: version.flowData }, caller)
    }
    await completeAccessKeyAdmission(req)
    if (unchanged) {
        return {
            chatflow: null,
            sha: null,
            body: {
                chatflow: { id: flow.id, name: flow.name, type: flow.type, updatedDate: flow.updatedDate },
                restoredFrom: sha,
                restoredTo: 'live',
                version: null,
                unchanged: true,
                recorded: false,
                historyError: null,
                ...credentialNotes(version)
            }
        }
    }

    const { versions } = record.title === undefined ? await flowVersionsService.listVersions(flow.id) : { versions: [] }
    const entry = versions.find((item) => item.sha.startsWith(sha))
    const update = new ChatFlow()
    update.id = flow.id
    update.flowData = version.flowData
    update.name = version.name
    // The saved type comes back too, so an Agentflow version is not stored as a chatflow.
    if (version.type) update.type = version.type as ChatFlow['type']
    update.category = (version.category || null) as unknown as string
    const subscriptionId = req.user?.activeOrganizationSubscriptionId || ''
    let recorded: Promise<string | null> = Promise.resolve(null)
    const liveToken =
        typeof record.expectedLiveUpdatedDate === 'string' && record.expectedLiveUpdatedDate
            ? record.expectedLiveUpdatedDate
            : flow.updatedDate
            ? (() => {
                  const instant = new Date(flow.updatedDate)
                  return Number.isFinite(instant.getTime()) ? instant.toISOString() : undefined
              })()
            : undefined
    const chatflow = await chatflowsService.updateChatflow(flow, update, orgId, workspaceId, subscriptionId, {
        versionRecord: {
            kind: record.kind,
            title: flowVersionsService.restoreTitle(sha, record.title ?? entry?.title, record.verb),
            ...(record.promotedFrom ? { promotedFrom: record.promotedFrom } : {})
        },
        actor: actorFromUser(req.user),
        caller: await harnessCallerFor(req),
        // The version replaces Live only while Live is still the canvas this check read.
        expectedFlowData: flow.flowData,
        ...(liveToken ? { expectedLiveUpdatedDate: liveToken } : {}),
        onVersionQueued: (result) => {
            recorded = result
        }
    })
    // The result of this save's own history record: a commit id, or null when it could not be written.
    const newSha = await recorded
    const after = newSha ? (await flowVersionsService.listVersions(flow.id)).versions.find((item) => item.sha === newSha) : undefined
    // Only what the page needs to go back to the right canvas; the canvas reloads the flow itself.
    return {
        chatflow,
        sha: newSha,
        body: {
            chatflow: { id: chatflow.id, name: chatflow.name, type: chatflow.type, updatedDate: chatflow.updatedDate },
            restoredFrom: sha,
            restoredTo: 'live',
            version: after || null,
            unchanged: false,
            recorded: Boolean(newSha),
            historyError: newSha ? null : flowVersionsService.lastErrorFor(flow.id),
            ...credentialNotes(version)
        }
    }
}

// Restore. When the canvas saves to a draft, the version becomes the draft and Live is untouched until
// Publish; Roll back Live is the way to change Live at once. Otherwise the version is put Live, as before.
const restoreVersion = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const sha = shaParam(req)
        const workspaceId = req.user?.activeWorkspaceId
        const orgId = req.user?.activeOrganizationId
        if (!workspaceId || !orgId) throw new AppError(StatusCodes.NOT_FOUND, 'Workspace not found.')
        const flow = await flowFor(req)
        assertPublishedFlow(flow)
        const drafts = await flowDraftsService.getDraftStatus(flow)
        if (drafts.mode !== 'draft') {
            return res.json((await putVersionLive(req, flow, sha, { kind: 'restore', verb: 'Restored' })).body)
        }
        const version = await versionFor(req, flow, sha)
        // A draft holds the canvas only, so a version of another kind of flow cannot become the draft.
        if (version.type && version.type !== flow.type) {
            throw new AppError(
                StatusCodes.CONFLICT,
                'This version is a different kind of flow, so it cannot become the draft. Use Roll back Live instead.'
            )
        }
        await assertRestorable(flow, version, 'restoreDraft', () => matchesLive(flow, sha, version))
        if (accessContext(req)?.routeAdmission) {
            const caller = await harnessCallerFor(req)
            assertCallerMayUseHarnesses(caller, canvasHarnessNames({ ...version }, flow))
            await validateReferencedHarnesses({ ...flow, flowData: version.flowData }, caller)
        }
        await completeAccessKeyAdmission(req)
        const restoreLiveInstant = flow.updatedDate ? new Date(flow.updatedDate) : null
        const restoreLiveToken =
            restoreLiveInstant && !Number.isNaN(restoreLiveInstant.getTime()) ? restoreLiveInstant.toISOString() : undefined
        const status = redactDraftStatus(
            await flowDraftsService.saveDraft(flow, version.flowData, {
                userId: req.user?.id || null,
                orgId,
                subscriptionId: req.user?.activeOrganizationSubscriptionId || '',
                caller: await harnessCallerFor(req),
                expectedDraftHash: drafts.draft?.hash ?? null,
                ...(restoreLiveToken ? { expectedLiveUpdatedDate: restoreLiveToken } : {})
            }),
            {
                datasets: await hasAnyPermission(req, 'datasets:view'),
                evaluators: await hasAnyPermission(req, 'evaluators:view')
            }
        )
        return res.json({
            chatflow: { id: flow.id, name: flow.name, type: flow.type, updatedDate: flow.updatedDate },
            restoredFrom: sha,
            restoredTo: 'draft',
            draft: status,
            version: null,
            // The version matches Live, so there is nothing left to publish.
            unchanged: !status.draft,
            recorded: false,
            historyError: null,
            ...credentialNotes(version)
        })
    } catch (error) {
        next(error)
    }
}

// The GitHub copy is server-wide. Its errors carry a plain sentence and a status, never the token.
function githubError(error: unknown): unknown {
    if (error instanceof GithubError) return new AppError(error.status, error.message)
    return error
}

const getGithub = async (_req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await flowVersionsService.getGithub().status())
    } catch (error) {
        next(githubError(error))
    }
}

const connectGithub = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const body = req.body || {}
        return res.json(
            await flowVersionsService.getGithub().connect(
                {
                    repo: body.repo,
                    branch: body.branch,
                    token: body.token,
                    credentialId: body.credentialId,
                    credentialName: body.credentialName,
                    host: body.host
                },
                req.user?.activeWorkspaceId
            )
        )
    } catch (error) {
        next(githubError(error))
    }
}

const disconnectGithub = async (_req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await flowVersionsService.getGithub().disconnect())
    } catch (error) {
        next(githubError(error))
    }
}

const pushGithub = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const reviewId = req.body?.reviewId
        if (reviewId !== undefined && (typeof reviewId !== 'string' || !/^[a-f0-9]{64}$/.test(reviewId))) {
            throw new GithubError(400, 'Invalid review. Check GitHub again.')
        }
        if (reviewId !== undefined && req.body?.acknowledgeOverwrite !== undefined && typeof req.body.acknowledgeOverwrite !== 'boolean') {
            throw new GithubError(400, 'Invalid review. Check GitHub again.')
        }
        const github = flowVersionsService.getGithub()
        return res.json(reviewId ? await github.tryNow(reviewId, req.body?.acknowledgeOverwrite === true) : await github.tryNow())
    } catch (error) {
        next(githubError(error))
    }
}

const reviewGithubFile = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { reviewId, file } = req.query
        if (typeof reviewId !== 'string' || !/^[a-f0-9]{64}$/.test(reviewId) || typeof file !== 'string' || !file) {
            throw new GithubError(400, 'Invalid review. Check GitHub again.')
        }
        const result = await flowVersionsService.getGithub().reviewFile(reviewId, file)
        res.setHeader('Cache-Control', 'no-store')
        return res.json(result)
    } catch (error) {
        next(githubError(error))
    }
}

const listGithubRepos = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(
            await flowVersionsService
                .getGithub()
                .listRepos(
                    { token: req.body?.token, credentialId: req.body?.credentialId, host: req.body?.host },
                    req.user?.activeWorkspaceId
                )
        )
    } catch (error) {
        next(githubError(error))
    }
}

const listGithubBranches = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(
            await flowVersionsService
                .getGithub()
                .listBranches(
                    { repo: req.body?.repo, token: req.body?.token, credentialId: req.body?.credentialId, host: req.body?.host },
                    req.user?.activeWorkspaceId
                )
        )
    } catch (error) {
        next(githubError(error))
    }
}

const createGithubRepo = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(
            await flowVersionsService
                .getGithub()
                .createRepo(
                    { token: req.body?.token, credentialId: req.body?.credentialId, name: req.body?.name, host: req.body?.host },
                    req.user?.activeWorkspaceId
                )
        )
    } catch (error) {
        next(githubError(error))
    }
}

const setEnvironment = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {}
        const environments = Object.prototype.hasOwnProperty.call(body, 'environments') ? body.environments : undefined
        return res.json(await flowVersionsService.getGithub().setEnvironment(body.environment ?? null, environments))
    } catch (error) {
        next(githubError(error))
    }
}

export default {
    reviewGithubFile,
    listGithubRepos,
    listGithubBranches,
    createGithubRepo,
    setEnvironment,
    getGithub,
    connectGithub,
    disconnectGithub,
    pushGithub,
    getStatus,
    listVersions,
    getVersion,
    diffVersion,
    restoreVersion
}
