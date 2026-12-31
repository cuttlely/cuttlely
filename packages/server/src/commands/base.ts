// First: the admin settings file goes into the environment before any other module reads it.
import { startState } from '../settings/bootstrap'
import { markTerminating } from '../settings/coordinatorRecovery'
import { Command, Flags } from '@oclif/core'
import logger from '../utils/logger'
import { drainTimeoutMs } from '../settings/runs'
import { encryptionKeyConflict } from '../settings/settingAlias'
import { captureInitialOwnerEnvironment } from '../identity/initialOwner'

export { startState }

enum EXIT_CODE {
    SUCCESS = 0,
    FAILED = 1
}

export abstract class BaseCommand extends Command {
    static flags = {
        // General Settings
        FLOWISE_FILE_SIZE_LIMIT: Flags.string(),
        CUTTLELY_FILE_SIZE_LIMIT: Flags.string(),
        CUSTOM_MCP_TOOLS_MAX_BYTES: Flags.string(),
        CUSTOM_MCP_AUTHORIZE_TIMEOUT_MS: Flags.string(),
        PORT: Flags.string(),
        CORS_ORIGINS: Flags.string(),
        MCP_CORS_ORIGINS: Flags.string(),
        IFRAME_ORIGINS: Flags.string(),
        DEBUG: Flags.string(),
        NUMBER_OF_PROXIES: Flags.string(),
        SHOW_COMMUNITY_NODES: Flags.string(),
        DISABLE_FLOWISE_TELEMETRY: Flags.string(),
        DISABLE_CUTTLELY_TELEMETRY: Flags.string(),
        DISABLED_NODES: Flags.string(),

        // Logging
        LOG_PATH: Flags.string(),
        LOG_LEVEL: Flags.string(),
        LOG_SANITIZE_BODY_FIELDS: Flags.string(),
        LOG_SANITIZE_HEADER_FIELDS: Flags.string(),

        // Custom tool/function dependencies
        TOOL_FUNCTION_BUILTIN_DEP: Flags.string(),
        TOOL_FUNCTION_EXTERNAL_DEP: Flags.string(),
        ALLOW_BUILTIN_DEP: Flags.string(),

        // Database
        DATABASE_TYPE: Flags.string(),
        DATABASE_PATH: Flags.string(),
        DATABASE_PORT: Flags.string(),
        DATABASE_HOST: Flags.string(),
        DATABASE_NAME: Flags.string(),
        DATABASE_USER: Flags.string(),
        DATABASE_PASSWORD: Flags.string(),
        DATABASE_SSL: Flags.string(),
        DATABASE_SSL_KEY_BASE64: Flags.string(),
        DATABASE_REJECT_UNAUTHORIZED: Flags.string(),

        // Langsmith tracing
        LANGCHAIN_TRACING_V2: Flags.string(),
        LANGCHAIN_ENDPOINT: Flags.string(),
        LANGCHAIN_API_KEY: Flags.string(),
        LANGCHAIN_PROJECT: Flags.string(),

        // Model list config
        MODEL_LIST_CONFIG_JSON: Flags.string(),

        // Storage
        STORAGE_TYPE: Flags.string(),
        BLOB_STORAGE_PATH: Flags.string(),
        S3_STORAGE_BUCKET_NAME: Flags.string(),
        S3_STORAGE_ACCESS_KEY_ID: Flags.string(),
        S3_STORAGE_SECRET_ACCESS_KEY: Flags.string(),
        S3_STORAGE_REGION: Flags.string(),
        S3_ENDPOINT_URL: Flags.string(),
        S3_FORCE_PATH_STYLE: Flags.string(),
        GOOGLE_CLOUD_STORAGE_CREDENTIAL: Flags.string(),
        GOOGLE_CLOUD_STORAGE_PROJ_ID: Flags.string(),
        GOOGLE_CLOUD_STORAGE_BUCKET_NAME: Flags.string(),
        GOOGLE_CLOUD_UNIFORM_BUCKET_ACCESS: Flags.string(),
        AZURE_BLOB_STORAGE_CONNECTION_STRING: Flags.string(),
        AZURE_BLOB_STORAGE_ACCOUNT_NAME: Flags.string(),
        AZURE_BLOB_STORAGE_ACCOUNT_KEY: Flags.string(),
        AZURE_BLOB_STORAGE_CONTAINER_NAME: Flags.string(),

        // Credentials / Secret Keys
        SECRETKEY_STORAGE_TYPE: Flags.string(),
        SECRETKEY_PATH: Flags.string(),
        FLOWISE_SECRETKEY_OVERWRITE: Flags.string(),
        CUTTLELY_SECRETKEY_OVERWRITE: Flags.string(),
        SECRETKEY_AWS_ACCESS_KEY: Flags.string(),
        SECRETKEY_AWS_SECRET_KEY: Flags.string(),
        SECRETKEY_AWS_REGION: Flags.string(),
        SECRETKEY_AWS_NAME: Flags.string(),

        // Queue
        MODE: Flags.string(),
        WORKER_CONCURRENCY: Flags.string(),
        QUEUE_NAME: Flags.string(),
        QUEUE_REDIS_EVENT_STREAM_MAX_LEN: Flags.string(),
        REMOVE_ON_AGE: Flags.string(),
        REMOVE_ON_COUNT: Flags.string(),
        REDIS_URL: Flags.string(),
        REDIS_HOST: Flags.string(),
        REDIS_PORT: Flags.string(),
        REDIS_USERNAME: Flags.string(),
        REDIS_PASSWORD: Flags.string(),
        REDIS_TLS: Flags.string(),
        REDIS_CERT: Flags.string(),
        REDIS_KEY: Flags.string(),
        REDIS_CA: Flags.string(),
        REDIS_KEEP_ALIVE: Flags.string(),
        ENABLE_BULLMQ_DASHBOARD: Flags.string(),

        // Security
        CUSTOM_MCP_SECURITY_CHECK: Flags.string(),
        CUSTOM_MCP_PROTOCOL: Flags.string(),
        CUSTOM_MCP_ALLOWED_ENV_VARS: Flags.string(),
        CUSTOM_MCP_TOOL_DESCRIPTION_MAX_LENGTH: Flags.string(),
        CUSTOM_MCP_TOOL_NAME_MAX_LENGTH: Flags.string(),
        CUSTOM_MCP_ALLOWED_COMMANDS: Flags.string(),
        CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS: Flags.string(),
        HTTP_DENY_LIST: Flags.string(),
        HTTP_SECURITY_CHECK: Flags.string(),
        PATH_TRAVERSAL_SAFETY: Flags.string(),
        TRUST_PROXY: Flags.string(),
        HTTP_KEEP_ALIVE_TIMEOUT_MS: Flags.string(),
        HTTP_HEADERS_TIMEOUT_MS: Flags.string(),
        OAUTH2_SECURITY_CHECK: Flags.string(),
        OAUTH2_ALLOWED_TOKEN_DOMAINS: Flags.string(),

        // Auth
        APP_URL: Flags.string(),
        SMTP_HOST: Flags.string(),
        SMTP_PORT: Flags.string(),
        SMTP_USER: Flags.string(),
        SMTP_PASSWORD: Flags.string(),
        SMTP_SECURE: Flags.string(),
        ALLOW_UNAUTHORIZED_CERTS: Flags.string(),
        SENDER_EMAIL: Flags.string(),
        JWT_AUTH_TOKEN_SECRET: Flags.string(),
        JWT_REFRESH_TOKEN_SECRET: Flags.string(),
        JWT_ISSUER: Flags.string(),
        JWT_AUDIENCE: Flags.string(),
        JWT_TOKEN_EXPIRY_IN_MINUTES: Flags.string(),
        JWT_REFRESH_TOKEN_EXPIRY_IN_MINUTES: Flags.string(),
        EXPIRE_AUTH_TOKENS_ON_RESTART: Flags.string(),
        EXPRESS_SESSION_SECRET: Flags.string(),
        SECURE_COOKIES: Flags.string(),
        INVITE_TOKEN_EXPIRY_IN_HOURS: Flags.string(),
        PASSWORD_RESET_TOKEN_EXPIRY_IN_MINS: Flags.string(),
        PASSWORD_SALT_HASH_ROUNDS: Flags.string(),
        TOKEN_HASH_SECRET: Flags.string(),
        WORKSPACE_INVITE_TEMPLATE_PATH: Flags.string(),

        // Enterprise
        LICENSE_URL: Flags.string(),
        FLOWISE_EE_LICENSE_KEY: Flags.string(),
        OFFLINE: Flags.string(),

        // Metrics
        POSTHOG_PUBLIC_API_KEY: Flags.string(),
        ENABLE_METRICS: Flags.string(),
        METRICS_PROVIDER: Flags.string(),
        METRICS_INCLUDE_NODE_METRICS: Flags.string(),
        METRICS_SERVICE_NAME: Flags.string(),
        METRICS_PREFIX: Flags.string(),
        METRICS_OPEN_TELEMETRY_METRIC_ENDPOINT: Flags.string(),
        METRICS_OPEN_TELEMETRY_PROTOCOL: Flags.string(),
        METRICS_OPEN_TELEMETRY_DEBUG: Flags.string(),
        CUTTLELY_OTEL_TRACES: Flags.string(),
        CUTTLELY_OTEL_TRACES_ENDPOINT: Flags.string(),
        CUTTLELY_OTEL_TRACES_PROTOCOL: Flags.string(),
        CUTTLELY_OTEL_TRACES_CONTENT: Flags.string(),
        CUTTLELY_OTEL_TRACES_CONTENT_MAX: Flags.string(),

        // Proxy
        GLOBAL_AGENT_HTTP_PROXY: Flags.string(),
        GLOBAL_AGENT_HTTPS_PROXY: Flags.string(),
        GLOBAL_AGENT_NO_PROXY: Flags.string(),

        // Document Loaders
        PUPPETEER_EXECUTABLE_FILE_PATH: Flags.string(),
        PLAYWRIGHT_EXECUTABLE_FILE_PATH: Flags.string(),

        // Schedule
        MIN_SCHEDULE_INTERVAL_SECONDS: Flags.string()
    }

    protected async stopProcess() {
        // Overridden method by child class
    }

    private terminating = false

    protected onTerminate() {
        return async () => {
            // A second SIGTERM or SIGINT (Ctrl+C twice) stops at once, without waiting for open requests.
            if (this.terminating) {
                logger.info('Second stop signal: shutting down now.')
                await this.failExit()
                return
            }
            this.terminating = true
            markTerminating()
            try {
                // Open requests get up to the drain time (settings/runs.ts); 5 more seconds to stop the app, then forced.
                const forceAfterMs = drainTimeoutMs() + 5000
                setTimeout(async () => {
                    logger.info(`Cuttlely was forced to shut down after ${Math.round(forceAfterMs / 1000)} secs`)
                    await this.failExit()
                }, forceAfterMs).unref()

                await this.stopProcess()
            } catch (error) {
                logger.error('There was an error shutting down Cuttlely...', error)
            }
        }
    }

    protected async gracefullyExit() {
        process.exit(EXIT_CODE.SUCCESS)
    }

    protected async failExit() {
        process.exit(EXIT_CODE.FAILED)
    }

    async init(): Promise<void> {
        await super.init()

        const terminate = this.onTerminate()
        let forwarded = false
        let first: { signal: NodeJS.Signals; forwarded: boolean } | undefined
        const stop = (signal: NodeJS.Signals) => {
            // A tree stop can reach us directly and through the supervisor, in either order.
            // Pair those two deliveries once. A repeat on either route still forces exit.
            if (first && first.signal === signal && first.forwarded !== forwarded) {
                first = undefined
                return
            }
            first = { signal, forwarded }
            return terminate()
        }
        process.on('SIGTERM', stop)
        process.on('SIGINT', stop)
        if (process.argv[2] === 'start' && process.env.CUTTLELY_COORDINATOR_SUPERVISED === '1' && process.channel && process.send) {
            process.on('message', (signal) => {
                if (signal !== 'SIGTERM' && signal !== 'SIGINT') return
                // Notify other signal listeners too, including telemetry shutdown.
                forwarded = true
                try {
                    process.emit(signal, signal)
                } finally {
                    forwarded = false
                }
            })
            process.channel.unref()
            process.send('ready-for-stop')
        }

        // Prevent throw new Error from crashing the app
        // TODO: Get rid of this and send proper error message to ui
        process.on('uncaughtException', (err) => {
            logger.error('uncaughtException: ', err)
        })

        process.on('unhandledRejection', (err) => {
            logger.error('unhandledRejection: ', err)
        })

        const { flags } = await this.parse(this.constructor as any)
        Object.keys(flags).forEach((key) => {
            if (Object.prototype.hasOwnProperty.call(flags, key) && flags[key]) {
                process.env[key] = flags[key]
            }
        })
        // Before anything can start a child process: keep the first-owner password values and drop them from env.
        captureInitialOwnerEnvironment(process.env)
        const conflict = encryptionKeyConflict(process.env)
        if (conflict) {
            logger.error(conflict)
            await this.failExit()
        }
    }
}
