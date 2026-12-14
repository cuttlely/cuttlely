import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveMemoryTarget } from './memory-target.mjs'

const MB = 1024 * 1024
const V2 = '/sys/fs/cgroup/memory.max'
const V1 = '/sys/fs/cgroup/memory/memory.limit_in_bytes'
function resolve(env = {}, files = { [V2]: String(2048 * MB) }, machineMB = 32768) {
    return resolveMemoryTarget(env, {
        readFile: (file) => {
            if (!(file in files)) throw new Error('unavailable')
            return files[file]
        },
        totalmem: () => machineMB * MB
    })
}

test('auto uses 65% of a numeric cgroup v2 limit, rounded down', () => {
    const result = resolve()
    assert.equal(result.nodeOptions, '--max-old-space-size=1331')
    assert.equal(result.info, 'Cuttlely heap: 1331 MB (auto, 65% of 2048 MB cgroup v2 limit)')
    assert.deepEqual(result.warnings, [])
})

test('a setting wins over auto and preserves other Node options', () => {
    const result = resolve({ CUTTLELY_MEMORY_TARGET_MB: '1024', NODE_OPTIONS: '--enable-source-maps' })
    assert.equal(result.nodeOptions, '--enable-source-maps --max-old-space-size=1024')
    assert.match(result.info, /1024 MB \(setting,/)
})

for (const options of [
    '--max-old-space-size=4096',
    '--enable-source-maps --max-old-space-size 4096',
    '--max_old_space_size=4096 --enable-source-maps',
    '"--max-old-space-size=4096"',
    '--max-old-space-size="4096"'
]) {
    test(`host heap wins over setting and auto: ${options}`, () => {
        const result = resolve({ NODE_OPTIONS: options, CUTTLELY_MEMORY_TARGET_MB: '1024' })
        assert.equal(result.nodeOptions, options)
        assert.equal(result.info, 'Cuttlely heap: 4096 MB (host, NODE_OPTIONS wins)')
        assert.deepEqual(result.warnings, [])
    })
}

test('the last host heap flag is the chosen value', () => {
    const result = resolve({ NODE_OPTIONS: '--max-old-space-size=1024 --max-old-space-size=2048' })
    assert.match(result.info, /2048 MB \(host,/)
})

test('a host heap does not need memory detection', () => {
    const result = resolveMemoryTarget(
        { NODE_OPTIONS: '--max-old-space-size=4096' },
        {
            readFile: () => {
                throw new Error('no cgroups')
            },
            totalmem: () => {
                throw new Error('no OS memory')
            }
        }
    )
    assert.match(result.info, /4096 MB \(host,/)
})

test('v2 max means machine memory even when a v1 limit exists', () => {
    const result = resolve({}, { [V2]: 'max\n', [V1]: String(1024 * MB) })
    assert.match(result.info, /21299 MB \(auto, 65% of 32768 MB machine memory\)/)
})

test('a numeric v1 limit is used when v2 is unavailable', () => {
    const result = resolve({}, { [V1]: String(4096 * MB) })
    assert.match(result.info, /2662 MB \(auto, 65% of 4096 MB cgroup v1 limit\)/)
})

for (const files of [{ [V1]: String(2n ** 60n) }, { [V1]: String(2n ** 63n - 4096n) }, {}]) {
    test(`unlimited or absent cgroups use machine memory: ${JSON.stringify(files)}`, () => {
        assert.match(resolve({}, files).info, /21299 MB \(auto, 65% of 32768 MB machine memory\)/)
    })
}

test('auto has a 512 MB floor', () => {
    assert.equal(resolve({}, { [V2]: String(512 * MB) }).nodeOptions, '--max-old-space-size=512')
})

test('explicit targets are clamped to the detected limit and say so', () => {
    const result = resolve({ CUTTLELY_MEMORY_TARGET_MB: '8192' })
    assert.equal(result.nodeOptions, '--max-old-space-size=2048')
    assert.match(result.info, /2048 MB \(setting, clamped to 2048 MB cgroup v2 limit\)/)
})

test('an explicit target can be clamped below 512 on a smaller host', () => {
    const result = resolve({ CUTTLELY_MEMORY_TARGET_MB: '512' }, { [V2]: String(256 * MB) })
    assert.equal(result.nodeOptions, '--max-old-space-size=256')
    assert.match(result.info, /setting, clamped/)
})

for (const value of ['abc', '100', '', '-512', '512.5', '1024MB', '1e3', 'Infinity', '99999999999999999999']) {
    test(`invalid target falls back to auto with a warning: ${JSON.stringify(value)}`, () => {
        const result = resolve({ CUTTLELY_MEMORY_TARGET_MB: value })
        assert.equal(result.nodeOptions, '--max-old-space-size=1331')
        assert.match(result.info, /\(auto,/)
        assert.equal(result.warnings.length, 1)
        assert.match(result.warnings[0], /CUTTLELY_MEMORY_TARGET_MB.*Using auto/)
    })
}

test('auto and an absent setting do not warn', () => {
    assert.deepEqual(resolve({ CUTTLELY_MEMORY_TARGET_MB: 'auto' }).warnings, [])
    assert.deepEqual(resolve().warnings, [])
})

test('bad cgroup contents do not throw and fall through to machine memory', () => {
    assert.match(resolve({}, { [V2]: 'garbage', [V1]: '-2' }).info, /machine memory/)
})

test('a helper failure never throws and leaves NODE_OPTIONS untouched with a warning', () => {
    let result
    assert.doesNotThrow(() => {
        result = resolveMemoryTarget(
            { NODE_OPTIONS: '--enable-source-maps' },
            {
                readFile: () => {
                    throw new Error('unavailable')
                },
                totalmem: () => {
                    throw new Error('unavailable')
                }
            }
        )
    })
    assert.equal(result.nodeOptions, '--enable-source-maps')
    assert.match(result.warnings[0], /could not be calculated.*unchanged/)
})
