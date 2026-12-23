import { CliFlowRequest } from './CliFlowRequest'
import { DashUpload } from './DashUpload'
import { ServerTrafficHour } from './ServerTrafficHour'
import { DashDatasetVersion } from './DashDatasetVersion'
import { ApiKeyReport } from './ApiKeyReport'
import { ApiKeyCredential } from './ApiKeyCredential'
import { ApiKeyResource } from './ApiKeyResource'
import { ApiKeyUsage } from './ApiKeyUsage'
import { ChatFlow } from './ChatFlow'
import { ChatMessage } from './ChatMessage'
import { ChatMessageFeedback } from './ChatMessageFeedback'
import { Credential } from './Credential'
import { Tool } from './Tool'
import { Assistant } from './Assistant'
import { Variable } from './Variable'
import { DocumentStore } from './DocumentStore'
import { DocumentStoreFileChunk } from './DocumentStoreFileChunk'
import { Lead } from './Lead'
import { UpsertHistory } from './UpsertHistory'
import { Dataset } from './Dataset'
import { DatasetRow } from './DatasetRow'
import { EvaluationRun } from './EvaluationRun'
import { Evaluation } from './Evaluation'
import { Evaluator } from './Evaluator'
import { ApiKey } from './ApiKey'
import { CustomTemplate } from './CustomTemplate'
import { Execution } from './Execution'
import { CustomMcpServer } from './CustomMcpServer'
import { IdentitySetupCode } from './identity/IdentitySetupCode'
import { LoginActivity } from './identity/LoginActivity'
import { LoginMethod } from './identity/LoginMethod'
import { Organization } from './identity/Organization'
import { OrganizationUser } from './identity/OrganizationUser'
import { Role } from './identity/Role'
import { User } from './identity/User'
import { Workspace } from './identity/Workspace'
import { WorkspaceShared } from './identity/WorkspaceShared'
import { WorkspaceUser } from './identity/WorkspaceUser'
import { ScheduleRecord } from './ScheduleRecord'
import { ScheduleTriggerLog } from './ScheduleTriggerLog'
import { FlowVersionState } from './FlowVersionState'
import { ModelPriceOverride } from './ModelPriceOverride'
import { TokenUsageDay } from './TokenUsageDay'
import { QueryLabState } from './QueryLabState'
import { QueryLabContract } from './QueryLabContract'
import { QueryLabContractRevision } from './QueryLabContractRevision'

export const entities = {
    ChatFlow,
    ChatMessage,
    ChatMessageFeedback,
    Credential,
    Tool,
    Assistant,
    Variable,
    UpsertHistory,
    DocumentStore,
    DocumentStoreFileChunk,
    Lead,
    Dataset,
    DatasetRow,
    Evaluation,
    EvaluationRun,
    Evaluator,
    ApiKey,
    ApiKeyCredential,
    ApiKeyResource,
    ApiKeyUsage,
    ApiKeyReport,
    User,
    IdentitySetupCode,
    LoginActivity,
    WorkspaceShared,
    CustomTemplate,
    Execution,
    CustomMcpServer,
    Organization,
    Role,
    OrganizationUser,
    Workspace,
    WorkspaceUser,
    LoginMethod,
    ScheduleRecord,
    ScheduleTriggerLog,
    ServerTrafficHour,
    FlowVersionState,
    DashDatasetVersion,
    DashUpload,
    CliFlowRequest,
    TokenUsageDay,
    ModelPriceOverride,
    QueryLabState,
    QueryLabContract,
    QueryLabContractRevision
}
