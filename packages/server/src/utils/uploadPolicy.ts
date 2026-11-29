import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'

// tsc rewrites import() into require(), which cannot load the ESM harness package.
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<UploadPolicy>

export interface UploadShape {
    rows: number | null
    sheets: string[]
}

export interface UploadQuestionPart {
    mode: 'stub' | 'prepend'
    block: string
    truncated: boolean
    source: unknown
}

export interface UploadPolicy {
    issueManagedUpload(
        scope: { workspace: string; flow: string; chat: string; caller?: { via: string; tryOwner?: string; apiKeyId?: string } },
        parts: string[],
        digest: string,
        callerQuestion?: string,
        chartName?: string
    ): Promise<string>
    parseCsvChartRequest(question?: string): unknown
    selectedCsvChartIndex(spec: unknown, names: string[]): number
    canCreatePredictionAttachment(): boolean
    createPredictionAttachment(scope: { workspace: string; flow: string; chat: string }, parts: string[]): string
    uploadHasText(buffer: Buffer): boolean
    describeSpreadsheet(filename: string, buffer: Buffer): Promise<UploadShape>
    shouldStubUpload(input: { filename?: string; size?: number; rows?: number | null }): boolean
    buildUploadQuestionPart(input: {
        name?: string
        mime?: string
        size?: number
        absolutePath?: string
        rows?: number | null
        sheets?: string[]
        extractedText?: string
        extractedTruncated?: boolean
    }): UploadQuestionPart
    assertAllowlistedUploadPath(candidate: string, roots?: string[]): string
    storageRootFromEnv(env?: NodeJS.ProcessEnv): string
}

let policy: Promise<UploadPolicy> | undefined

export function loadUploadPolicy(): Promise<UploadPolicy> {
    if (!policy) {
        policy = findPolicy().catch((error) => {
            policy = undefined
            throw error
        })
    }
    return policy
}

async function findPolicy(): Promise<UploadPolicy> {
    let dir = __dirname
    for (let i = 0; i < 8; i += 1) {
        const candidates = [path.join(dir, 'packages', 'harness', 'uploads.mjs'), path.join(dir, 'harness', 'uploads.mjs')]
        const candidate = candidates.find((file) => fs.existsSync(file))
        if (candidate) return importEsm(pathToFileURL(candidate).href)
        dir = path.dirname(dir)
    }
    throw new Error('Cuttlely upload policy was not found in this checkout.')
}
