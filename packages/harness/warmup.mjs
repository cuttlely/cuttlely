// Process-local evidence: a successful request warms only its own compiled profile.
// A probe checks the shared runtime without claiming every profile is initialized.
export class WarmupCoordinator {
    constructor({ now = Date.now, recentMs = () => 300000 } = {}) {
        this.now = now
        this.recentMs = recentMs
        this.runtimes = new Map()
    }

    runtime(url) {
        const key = String(url).replace(/\/$/, '')
        if (!this.runtimes.has(key))
            this.runtimes.set(key, {
                profiles: new Map(),
                active: 0,
                pending: null,
                queued: null,
                healthPending: null,
                unavailableUntil: 0
            })
        return this.runtimes.get(key)
    }

    begin(url) {
        const runtime = this.runtime(url)
        runtime.active++
        return () => runtime.active--
    }

    succeeded(url, profile, version, at = this.now()) {
        const runtime = this.runtime(url)
        runtime.profiles.set(profile, { version, at })
        runtime.unavailableUntil = 0
    }

    failed(url, profile) {
        this.runtime(url).profiles.delete(profile)
    }

    unavailable(url) {
        this.runtime(url).profiles.clear()
    }

    run({ url, targets, names, healthy, warm, mode = 'probe' }) {
        if (mode === 'off' || (Array.isArray(targets) && !targets.length)) return Promise.resolve([])
        const runtime = this.runtime(url)
        if (!runtime.pending) return this.start(runtime, { url, targets, names, healthy, warm, mode })
        // Retain one request and one promise, regardless of how many timers or
        // saves arrive. Factories receive the union only when that cycle starts.
        if (!runtime.queued) {
            let resolve, reject
            const promise = new Promise((yes, no) => {
                resolve = yes
                reject = no
            })
            runtime.queued = { url, targets, names: names ? new Set(names) : undefined, healthy, warm, mode, promise, resolve, reject }
        } else {
            const queued = runtime.queued
            if (!names) queued.names = undefined
            else if (queued.names) for (const name of names) queued.names.add(name)
            if (Array.isArray(targets)) {
                const union = new Map(queued.targets.map((target) => [target.profile, target]))
                for (const target of targets) union.set(target.profile, target)
                queued.targets = [...union.values()]
            } else queued.targets = targets
            queued.healthy = healthy
            queued.warm = warm
            if (mode === 'full') queued.mode = mode
        }
        return runtime.queued.promise
    }

    start(runtime, options) {
        const pending = Promise.resolve().then(() => this.cycle(runtime, options))
        runtime.pending = pending
        const finish = () => {
            runtime.pending = null
            const queued = runtime.queued
            runtime.queued = null
            if (queued) {
                this.start(runtime, { ...queued, names: queued.names ? [...queued.names] : undefined }).then(queued.resolve, queued.reject)
            }
        }
        pending.then(finish, finish)
        return pending
    }

    async cycle(runtime, { url, targets, names, healthy, warm, mode }) {
        if (runtime.active) return []
        if (typeof targets === 'function') targets = await targets(names)
        if (!targets.length) return []
        // Failed health invalidates evidence from the old runtime process.
        if (!(await healthy())) {
            runtime.profiles.clear()
            return []
        }
        if (runtime.active) return []
        const current = (target) => runtime.profiles.get(target.profile)?.version === target.version
        const cold = mode === 'full' ? targets : targets.filter((target) => !current(target))
        const recent =
            mode !== 'full' &&
            targets.some((target) => current(target) && this.now() - runtime.profiles.get(target.profile).at < this.recentMs())
        if (!cold.length && recent) return []
        const results = []
        const runOne = async (target) => {
            const result = await warm(target)
            results.push(result)
            if (result.status === 'warm') this.succeeded(url, target.profile, target.version)
            else this.failed(url, target.profile)
            return result.status === 'warm'
        }
        // Probe exactly one idle profile. On cold start that probe is also its
        // warm-up; do not pay for another run of the same specialist.
        const probe = cold[0] || targets[0]
        if (!recent && !(await runOne(probe))) return results
        const remaining = cold.filter((target) => recent || target !== probe)
        let cursor = 0
        const workers = await Promise.allSettled(
            Array.from({ length: Math.min(2, remaining.length) }, async () => {
                while (cursor < remaining.length && !runtime.active) {
                    const target = remaining[cursor++]
                    await runOne(target)
                }
            })
        )
        const failed = workers.find((worker) => worker.status === 'rejected')
        if (failed) throw failed.reason
        return results
    }
}

export const warmupCoordinator = new WarmupCoordinator({
    recentMs: () => {
        const minutes = Number(process.env.CUTTLELY_HERMES_KEEP_WARM_MINUTES)
        return (Number.isFinite(minutes) && minutes > 0 ? minutes : 5) * 60000
    }
})
