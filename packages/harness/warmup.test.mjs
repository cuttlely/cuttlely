import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WarmupCoordinator } from './warmup.mjs'

function fixture() {
    let now = 1000
    const coordinator = new WarmupCoordinator({ now: () => now, recentMs: () => 100 })
    const targets = ['a', 'b', 'c', 'd', 'e'].map((profile) => ({ profile, version: {} }))
    const seen = []
    const options = {
        url: 'http://localhost:9999',
        targets,
        healthy: async () => true,
        warm: async (target) => {
            seen.push(target.profile)
            return { profile: target.profile, status: 'warm' }
        }
    }
    return {
        coordinator,
        targets,
        seen,
        options,
        advance: () => {
            now += 200
        }
    }
}

test('cold start probes first, warms remaining profiles at most two at a time, then idle cycles probe only one', async () => {
    const f = fixture()
    let active = 0
    let peak = 0
    f.options.warm = async (target) => {
        f.seen.push(target.profile)
        active++
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active--
        return { profile: target.profile, status: 'warm' }
    }
    assert.equal((await f.coordinator.run(f.options)).length, 5)
    assert.equal(peak, 2)
    assert.equal(f.seen[0], 'a')
    assert.equal((await f.coordinator.run(f.options)).length, 0)
    f.advance()
    assert.equal((await f.coordinator.run(f.options)).length, 1)
    assert.equal(f.seen.length, 6)
})

test('recent real traffic skips the probe; changed and cold profiles still get warmed', async () => {
    const f = fixture()
    await f.coordinator.run(f.options)
    f.advance()
    f.coordinator.succeeded(f.options.url, 'b', f.targets[1].version)
    assert.deepEqual(await f.coordinator.run(f.options), [])
    f.targets[2] = { profile: 'c', version: {} }
    assert.deepEqual(
        (await f.coordinator.run(f.options)).map((r) => r.profile),
        ['c']
    )
})

test('an unsuccessful probe stops fanout and a failed health check invalidates old warmth', async () => {
    const f = fixture()
    const fail = {
        ...f.options,
        warm: async (t) => {
            f.seen.push(t.profile)
            return { status: 'failed' }
        }
    }
    assert.equal((await f.coordinator.run(fail)).length, 1)
    assert.deepEqual(f.seen, ['a'])
    await f.coordinator.run(f.options)
    assert.deepEqual(await f.coordinator.run({ ...f.options, healthy: async () => false }), [])
    assert.equal((await f.coordinator.run(f.options)).length, 5)
})

test('active user work suppresses background calls, failure does not become recent success', async () => {
    const f = fixture()
    const finish = f.coordinator.begin(f.options.url)
    assert.deepEqual(await f.coordinator.run(f.options), [])
    finish()
    await f.coordinator.run(f.options)
    f.coordinator.failed(f.options.url, 'c')
    assert.deepEqual(
        (await f.coordinator.run(f.options)).map((r) => r.profile),
        ['c']
    )
})

test('overlapping startup, timer and save calls serialize without dropping the changed profile', async () => {
    const f = fixture()
    let release
    let enter
    const entered = new Promise((r) => {
        enter = r
    })
    const gate = new Promise((r) => {
        release = r
    })
    const first = f.coordinator.run({
        ...f.options,
        healthy: async () => {
            enter()
            await gate
            return true
        }
    })
    await entered
    const changed = { profile: 'f', version: {} }
    const second = f.coordinator.run({ ...f.options, targets: [changed] })
    release()
    await first
    assert.deepEqual(
        (await second).map((r) => r.profile),
        ['f']
    )
    assert.deepEqual(f.seen, ['a', 'b', 'c', 'd', 'e', 'f'])
})

test('user work arriving during the probe defers remaining cold profiles until the next cycle', async () => {
    const f = fixture()
    let finish
    const warm = f.options.warm
    const results = await f.coordinator.run({
        ...f.options,
        warm: async (target) => {
            finish = f.coordinator.begin(f.options.url)
            return warm(target)
        }
    })
    assert.equal(results.length, 1)
    finish()
    assert.equal((await f.coordinator.run(f.options)).length, 4)
})

test('failure while checking health releases the cycle so a later call can recover', async () => {
    const f = fixture()
    await assert.rejects(
        f.coordinator.run({
            ...f.options,
            healthy: async () => {
                throw new Error('health unavailable')
            }
        }),
        /unavailable/
    )
    assert.equal((await f.coordinator.run(f.options)).length, 5)
})

test('a failed warm-up waits for its sibling before releasing the cycle to a queued save', async () => {
    const f = fixture()
    let release
    let enter
    const entered = new Promise((r) => {
        enter = r
    })
    const gate = new Promise((r) => {
        release = r
    })
    const first = f.coordinator
        .run({
            ...f.options,
            targets: f.targets.slice(0, 3),
            warm: async (target) => {
                if (target.profile === 'b') throw new Error('setup failed')
                if (target.profile === 'c') {
                    enter()
                    await gate
                }
                return f.options.warm(target)
            }
        })
        .then(
            () => null,
            (error) => error
        )
    await entered
    const next = f.coordinator.run({ ...f.options, targets: [{ profile: 'new', version: {} }] })
    await new Promise((r) => setImmediate(r))
    assert.ok(!f.seen.includes('new'))
    release()
    assert.match((await first).message, /setup failed/)
    assert.deepEqual(
        (await next).map((result) => result.profile),
        ['new']
    )
    assert.equal((await f.coordinator.run(f.options)).length, 3)
})

test('Off makes no health checks or model calls', async () => {
    const f = fixture()
    let healthChecks = 0
    assert.deepEqual(
        await f.coordinator.run({
            ...f.options,
            mode: 'off',
            healthy: async () => {
                healthChecks++
                return true
            }
        }),
        []
    )
    assert.equal(healthChecks, 0)
    assert.deepEqual(f.seen, [])
})

test('Timed full warmup warms every profile again, even when recently successful', async () => {
    const f = fixture()
    await f.coordinator.run(f.options)
    assert.equal((await f.coordinator.run({ ...f.options, mode: 'full' })).length, 5)
    assert.equal(f.seen.length, 10)
    assert.deepEqual(await f.coordinator.run(f.options), [])
})

test('twenty callers during unanswered health share one queued follow-up and defer target building', async () => {
    const f = fixture()
    let release
    let healthCalls = 0
    const gate = new Promise((resolve) => {
        release = resolve
    })
    const builds = []
    const options = {
        ...f.options,
        names: ['first'],
        targets: async (names) => {
            builds.push(names)
            return names.map((profile) => ({ profile, version: {} }))
        },
        healthy: async () => {
            healthCalls++
            await gate
            return false
        }
    }
    const first = f.coordinator.run(options)
    await new Promise((resolve) => setImmediate(resolve))
    const queued = Array.from({ length: 20 }, (_, i) => f.coordinator.run({ ...options, names: [`saved-${i}`] }))
    const runtime = f.coordinator.runtime(options.url)
    assert.equal(new Set(queued).size, 1, 'all queued callers share one promise')
    assert.equal(runtime.queued.promise, queued[0])
    assert.equal(runtime.queued.names.size, 20)
    assert.equal(builds.length, 1, 'queued callers do not build targets')
    assert.equal(healthCalls, 1)
    release()
    await Promise.all([first, ...queued])
    assert.equal(builds.length, 2)
    assert.deepEqual(new Set(builds[1]), new Set(Array.from({ length: 20 }, (_, i) => `saved-${i}`)))
    assert.equal(healthCalls, 2)
    assert.equal(runtime.pending, null)
    assert.equal(runtime.queued, null)
    assert.deepEqual(f.seen, [])
})

test('coalesced saves warm the union, using the latest saved profiles when the follow-up starts', async () => {
    const f = fixture()
    let release
    const gate = new Promise((resolve) => {
        release = resolve
    })
    const first = f.coordinator.run({
        ...f.options,
        healthy: async () => {
            await gate
            return true
        }
    })
    const saved = new Map([
        ['new-a', { profile: 'new-a', version: {} }],
        ['new-b', { profile: 'new-b', version: {} }]
    ])
    const targets = async (names) => (names || [...saved.keys()]).map((name) => saved.get(name))
    const a = f.coordinator.run({ ...f.options, targets, names: ['new-a'] })
    const b = f.coordinator.run({ ...f.options, targets, names: ['new-b'] })
    const latest = { profile: 'new-a', version: {} }
    saved.set('new-a', latest)
    release()
    await first
    assert.deepEqual(
        (await a).map((r) => r.profile),
        ['new-a', 'new-b']
    )
    assert.equal(a, b)
    assert.equal(f.coordinator.runtime(f.options.url).profiles.get('new-a').version, latest.version)
})

test('a queued all-roster timer includes profiles saved before it starts and retains full mode', async () => {
    const f = fixture()
    let release
    const gate = new Promise((resolve) => {
        release = resolve
    })
    const first = f.coordinator.run({
        ...f.options,
        healthy: async () => {
            await gate
            return true
        }
    })
    const builds = []
    const targets = async (names) => {
        builds.push(names)
        return f.targets
    }
    const save = f.coordinator.run({ ...f.options, targets, names: ['a'], mode: 'full' })
    const timer = f.coordinator.run({ ...f.options, targets })
    f.coordinator.run({ ...f.options, targets, names: ['b'] })
    release()
    await first
    assert.equal(save, timer)
    assert.equal((await timer).length, 5)
    assert.deepEqual(builds, [undefined])
})

test('Hermes health is single-flight per runtime and backs off only background work after failure', async (t) => {
    const { hermesHealthy } = await import('./run.mjs')
    const { warmupCoordinator } = await import('./warmup.mjs')
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
    const key = 'CUTTLELY_HERMES_KEEP_WARM_MINUTES'
    const before = process.env[key]
    t.after(() => {
        if (before === undefined) delete process.env[key]
        else process.env[key] = before
        warmupCoordinator.runtimes.delete(url)
        warmupCoordinator.runtimes.delete(other)
    })
    const url = 'http://health-test:8642'
    const other = 'http://other-health-test:8642'
    process.env[key] = '2'
    let fetches = 0
    const fetchImpl = async () => {
        fetches++
        throw new Error('connection refused')
    }
    const first = hermesHealthy(url, fetchImpl, 2000)
    const callers = Array.from({ length: 20 }, () => hermesHealthy(url + '/', fetchImpl, 2000))
    assert.ok(callers.every((pending) => pending === first))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(fetches, 1)
    t.mock.timers.tick(2000)
    assert.equal(await first, false)
    assert.equal(warmupCoordinator.runtime(url).healthPending, null)
    assert.equal(await hermesHealthy(url, fetchImpl, 2000), false)
    assert.equal(fetches, 1)
    assert.equal(await hermesHealthy(other, async () => ({ ok: true }), 2000), true, 'runtime cooldowns are independent')
    t.mock.timers.tick(119999)
    assert.equal(await hermesHealthy(url, fetchImpl, 2000), false)
    assert.equal(fetches, 1)
    t.mock.timers.tick(1)
    assert.equal(
        await hermesHealthy(
            url,
            async () => {
                fetches++
                return { ok: true }
            },
            2000
        ),
        true
    )
    assert.equal(fetches, 2)
    // A genuine successful request is evidence of recovery even during cooldown.
    assert.equal(await hermesHealthy(url, fetchImpl, 0), false)
    const finish = warmupCoordinator.begin(url)
    warmupCoordinator.succeeded(url, 'real-profile', 'v1')
    finish()
    assert.equal(await hermesHealthy(url, async () => ({ ok: true }), 2000), true)
    assert.equal(warmupCoordinator.runtime(url).unavailableUntil, 0)
})

test('failed Hermes health uses a five-minute cooldown when the keep-warm period is unset', async (t) => {
    const { hermesHealthy } = await import('./run.mjs')
    const { warmupCoordinator } = await import('./warmup.mjs')
    const key = 'CUTTLELY_HERMES_KEEP_WARM_MINUTES'
    const before = process.env[key]
    delete process.env[key]
    const url = 'http://default-health-test:8642'
    t.after(() => {
        if (before === undefined) delete process.env[key]
        else process.env[key] = before
        warmupCoordinator.runtimes.delete(url)
    })
    t.mock.timers.enable({ apis: ['Date'], now: 1000 })
    assert.equal(await hermesHealthy(url, async () => ({ ok: false }), 0), false)
    assert.equal(warmupCoordinator.runtime(url).unavailableUntil, 301000)
})
