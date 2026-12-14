// Only serving processes receive these options. Settings loaders and other startup helpers keep the host environment.
import { readFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { pathToFileURL } from 'node:url'

const MB = 1024 * 1024
const V2 = '/sys/fs/cgroup/memory.max'
const V1 = '/sys/fs/cgroup/memory/memory.limit_in_bytes'

function memoryLimit(readFile, machineMemory) {
    for (const [file, source] of [
        [V2, 'cgroup v2 limit'],
        [V1, 'cgroup v1 limit']
    ]) {
        let text
        try {
            text = String(readFile(file, 'utf8')).trim()
        } catch {
            continue
        }
        if (file === V2 && text === 'max') break
        if (!/^\d+$/.test(text)) continue
        const bytes = BigInt(text)
        if (file === V1 && bytes >= 2n ** 60n) break
        if (bytes >= BigInt(MB) && Number.isSafeInteger(Number(bytes))) {
            return { mb: Math.floor(Number(bytes) / MB), source }
        }
    }
    const bytes = machineMemory()
    if (!Number.isFinite(bytes) || bytes < MB) throw new Error('Memory limit unavailable')
    return { mb: Math.floor(bytes / MB), source: 'machine memory' }
}

/** No setting, unreadable cgroup file or detection failure may prevent startup. */
export function resolveMemoryTarget(env = process.env, { readFile = readFileSync, totalmem: machineMemory = totalmem } = {}) {
    const nodeOptions = env.NODE_OPTIONS ?? ''
    try {
        // Node accepts hyphens or underscores, a space or =, and double-quoted options.
        const host = [...nodeOptions.matchAll(/(?:^|[\s"])--max[-_]old[-_]space[-_]size(?==|[\s"]|$)(?:[=\s"]+(\d+))?/g)]
        if (host.length) {
            const value = host.at(-1)[1]
            return {
                nodeOptions,
                info: `Cuttlely heap: ${value ? `${Number(value)} MB` : 'host value'} (host, NODE_OPTIONS wins)`,
                warnings: []
            }
        }
        const limit = memoryLimit(readFile, machineMemory)
        const raw = env.CUTTLELY_MEMORY_TARGET_MB
        const text = String(raw ?? 'auto').trim()
        const numeric = /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) >= 512
        const warnings = []
        if (!numeric && text !== 'auto') {
            warnings.push('CUTTLELY_MEMORY_TARGET_MB must be auto or a whole number of MB at least 512. Using auto.')
        }
        const chosen = numeric ? Math.min(Number(text), limit.mb) : Math.max(512, Math.floor(limit.mb * 0.65))
        const detail = numeric
            ? `${Number(text) > limit.mb ? 'clamped to ' : ''}${limit.mb} MB ${limit.source}`
            : `65% of ${limit.mb} MB ${limit.source}`
        return {
            nodeOptions: `${nodeOptions}${nodeOptions ? ' ' : ''}--max-old-space-size=${chosen}`,
            info: `Cuttlely heap: ${chosen} MB (${numeric ? 'setting' : 'auto'}, ${detail})`,
            warnings
        }
    } catch {
        return {
            nodeOptions,
            info: null,
            warnings: ['Cuttlely heap could not be calculated. Leaving NODE_OPTIONS unchanged.']
        }
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const result = resolveMemoryTarget()
    for (const warning of result.warnings) process.stderr.write(`Warning: ${warning}\n`)
    if (result.info) process.stderr.write(`${result.info}\n`)
    process.stdout.write(result.nodeOptions)
}
