import { accessKeyRouteGuard } from '../services/accessKeys/routes'
import dashflowsRouter, { publicDashflowsRouter } from './dashflows'
import express from 'express'
import agentflowv2GeneratorRouter from './agentflowv2-generator'
import apikeyRouter from './apikey'
import builderRouter from './builder'
import assistantsRouter from './assistants'
import attachmentsRouter from './attachments'
import chatMessageRouter from './chat-messages'
import chatflowsRouter from './chatflows'
import demoRouter from './demo'
import chatflowsStreamingRouter from './chatflows-streaming'
import chatflowsUploadsRouter from './chatflows-uploads'
import componentsCredentialsRouter from './components-credentials'
import componentsCredentialsIconRouter from './components-credentials-icon'
import credentialsRouter from './credentials'
import queryLabRouter from './query-lab'
import customMcpServersRouter from './custom-mcp-servers'
import datasetRouter from './dataset'
import documentStoreRouter from './documentstore'
import evaluationsRouter from './evaluations'
import evaluatorsRouter from './evaluator'
import executionsRouter from './executions'
import exportImportRouter from './export-import'
import feedbackRouter from './feedback'
import fetchLinksRouter from './fetch-links'
import flowConfigRouter from './flow-config'
import getUploadFileRouter from './get-upload-file'
import internalChatmessagesRouter from './internal-chat-messages'
import internalPredictionRouter from './internal-predictions'
import leadsRouter from './leads'
import logRouter from './log'
import loadPromptRouter from './load-prompts'
import marketplacesRouter from './marketplaces'
import mcpEndpointRouter from './mcp-endpoint'
import mcpServerRouter from './mcp-server'
import nodeConfigRouter from './node-configs'
import nodeCustomFunctionRouter from './node-custom-functions'
import nodeIconRouter from './node-icons'
import nodeLoadMethodRouter from './node-load-methods'
import nodesRouter from './nodes'
import nvidiaNimRouter from './nvidia-nim'
import oauth2Router from './oauth2'
import openaiAssistantsRouter from './openai-assistants'
import openaiAssistantsFileRouter from './openai-assistants-files'
import openaiAssistantsVectorStoreRouter from './openai-assistants-vector-store'
import openaiRealtimeRouter from './openai-realtime'
import pingRouter from './ping'
import pinnedQueriesRouter from './pinned-queries'
import predictionRouter from './predictions'
import orchestrateRouter from './orchestrate'
import a2aRouter from './a2a'
import promptListsRouter from './prompts-lists'
import publicChatbotRouter from './public-chatbots'
import publicChatflowsRouter from './public-chatflows'
import publicExecutionsRouter from './public-executions'
import settingsRouter from './settings'
import serverSettingsRouter from './server-settings'
import serverMetricsRouter from './server-metrics'
import serverSetupRouter from './server-setup'
import { trackRuns } from '../settings/runs'
import { refuseRunsWhileBootPass } from '../services/harnesses/bootGate'
import modelPricesRouter from './model-prices'
import statsRouter from './stats'
import textToSpeechRouter from './text-to-speech'
import toolsRouter from './tools'
import upsertHistoryRouter from './upsert-history'
import validationRouter from './validation'
import variablesRouter from './variables'
import vectorRouter from './vectors'
import verifyRouter from './verify'
import versionRouter from './versions'
import webhookRouter from './webhook'
import webhookListenerRouter from './webhook-listener'

import harnessesRouter from './harnesses'
import flowVersionsRouter from './flow-versions'
import flowDraftsRouter, { projectsRouter } from './flow-drafts'
import importVerifyRouter from './import-verify'
import etlRouter from './etl'
import {
    identityAccountRouter,
    identityAuthRouter,
    identityOrgUserRouter,
    identityRoleRouter,
    identityRolesRouter,
    identityUserRouter,
    identityUsersRouter,
    identityWorkspaceRouter,
    identityWorkspaceUserRouter,
    identityAuditRouter,
    identityAuthenticationRouter,
    oidcAdminRouter,
    oidcAuthRouter,
    identityScimRouter
} from '../identity'
import { closedRouter, denyClosedFeature } from '../identity/ossPlatform'
import { uiIconRateLimiter, uiPageRateLimiter } from '../utils/rateLimit'
import { getRunningExpressApp } from '../utils/getRunningExpressApp'

const router = express.Router()

// The routers below that take uiPageRateLimiter() sign people in, check an API key, or call out to an OAuth provider
// or MCP server. Each call is its own per-client counter with the page-load budget, so people behind one shared address
// are not locked out. The two icon routers read icon files without a session and take uiIconRateLimiter() instead: the
// page-load budget plus three times the loaded nodes or credentials, because the node palette and the credential
// dialogs request every icon at once.
const loadedNodeCount = () => Object.keys(getRunningExpressApp().nodesPool.componentNodes).length
const loadedCredentialCount = () => Object.keys(getRunningExpressApp().nodesPool.componentCredentials).length

// Chat and prediction answer 503 while the boot profile compile has not finished. The health check is not one of
// those routes; it has its own 503 in the ping handler.
router.use(refuseRunsWhileBootPass)
// Runs in progress are counted so Restart can let them finish (settings/runs.ts).
router.use(trackRuns)
router.use(accessKeyRouteGuard)

router.use('/ping', pingRouter)
router.use('/apikey', apikeyRouter)
router.use('/assistants', assistantsRouter)
router.use('/attachments', attachmentsRouter)
router.use('/chatflows', chatflowsRouter)
router.use('/demo', demoRouter)
router.use('/dashflows', dashflowsRouter)
router.use('/public-dashflows', publicDashflowsRouter)
router.use('/harnesses', harnessesRouter)
router.use('/flow-versions', flowVersionsRouter)
router.use('/flow-drafts', flowDraftsRouter)
router.use('/projects', projectsRouter)
router.use('/import-verify', importVerifyRouter)
router.use('/pinned-queries', pinnedQueriesRouter)
router.use('/etl', etlRouter)
router.use('/chatflows-streaming', chatflowsStreamingRouter)
router.use('/chatmessage', chatMessageRouter)
router.use('/chatflows-uploads', chatflowsUploadsRouter)
router.use('/components-credentials', componentsCredentialsRouter)
router.use('/components-credentials-icon', uiIconRateLimiter(loadedCredentialCount), componentsCredentialsIconRouter)
router.use('/credentials', credentialsRouter)
router.use('/query-lab', queryLabRouter)
router.use('/datasets', denyClosedFeature('feat:datasets'), datasetRouter)
router.use('/document-store', documentStoreRouter)
router.use('/evaluations', denyClosedFeature('feat:evaluations'), evaluationsRouter)
router.use('/evaluators', denyClosedFeature('feat:evaluators'), evaluatorsRouter)
router.use('/export-import', exportImportRouter)
router.use('/feedback', feedbackRouter)
router.use('/fetch-links', fetchLinksRouter)
router.use('/flow-config', flowConfigRouter)
router.use('/internal-chatmessage', internalChatmessagesRouter)
router.use('/internal-prediction', internalPredictionRouter)
router.use('/get-upload-file', getUploadFileRouter)
router.use('/leads', leadsRouter)
router.use('/load-prompt', loadPromptRouter)
router.use('/marketplaces', marketplacesRouter)
router.use('/node-config', nodeConfigRouter)
router.use('/node-custom-function', nodeCustomFunctionRouter)
router.use('/node-icon', uiIconRateLimiter(loadedNodeCount), nodeIconRouter)
router.use('/node-load-method', nodeLoadMethodRouter)
router.use('/nodes', nodesRouter)
router.use('/oauth2-credential', uiPageRateLimiter(), oauth2Router)
router.use('/openai-assistants', openaiAssistantsRouter)
router.use('/openai-assistants-file', openaiAssistantsFileRouter)
router.use('/openai-assistants-vector-store', openaiAssistantsVectorStoreRouter)
router.use('/openai-realtime', openaiRealtimeRouter)
router.use('/prediction', predictionRouter)
router.use('/orchestrate', orchestrateRouter)
router.use('/a2a', a2aRouter)
router.use('/prompts-list', promptListsRouter)
router.use('/public-chatbotConfig', publicChatbotRouter)
router.use('/public-chatflows', publicChatflowsRouter)
router.use('/public-executions', publicExecutionsRouter)
router.use('/stats', statsRouter)
router.use('/model-prices', modelPricesRouter)
router.use('/tools', toolsRouter)
router.use('/variables', variablesRouter)
router.use('/vector', vectorRouter)
router.use('/verify', uiPageRateLimiter(), verifyRouter)
router.use('/webhook', webhookRouter)
router.use('/webhook-listener', webhookListenerRouter)
router.use('/version', versionRouter)
router.use('/upsert-history', upsertHistoryRouter)
router.use('/settings', settingsRouter)
router.use('/server-settings', serverSettingsRouter)
router.use('/server-metrics', serverMetricsRouter)
router.use('/server-setup', serverSetupRouter)
router.use('/pricing', closedRouter())
router.use('/nvidia-nim', nvidiaNimRouter)
router.use('/executions', executionsRouter)
router.use('/validation', validationRouter)
router.use('/agentflowv2-generator', agentflowv2GeneratorRouter)
router.use('/builder', builderRouter)
router.use('/text-to-speech', textToSpeechRouter)
router.use('/custom-mcp-servers', uiPageRateLimiter(), customMcpServersRouter)
router.use('/mcp-server', mcpServerRouter)
router.use('/mcp', mcpEndpointRouter)

// Teams, users, and roles are the identity directory. Auth and account do not
// fall through to a commercial router. Export and import answer 404.
router.use('/auth/oidc', uiPageRateLimiter(), oidcAuthRouter)
router.use('/auth', uiPageRateLimiter(), identityAuthRouter)
router.use('/account', uiPageRateLimiter(), identityAccountRouter)
router.use('/user', identityUserRouter)
router.use('/users', identityUsersRouter)
router.use('/role', identityRoleRouter)
router.use('/roles', identityRolesRouter)
router.use('/organizationuser', identityOrgUserRouter)
router.use('/workspace', identityWorkspaceRouter)
router.use('/workspaceuser', identityWorkspaceUserRouter)
router.use('/audit', identityAuditRouter)
router.use('/authentication-settings/oidc', oidcAdminRouter)
router.use('/authentication-settings', identityAuthenticationRouter)
router.use('/scim/v2', identityScimRouter)
router.use('/organization', closedRouter())
router.use('/loginmethod', closedRouter())
router.use('/logs', logRouter)

export default router
