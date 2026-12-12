// Only the digest exercised by the image checks may acquire a tag. Publish the version first.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { compareSemver } from './release.mjs'

function run(command, args) {
    return execFileSync(command, args, { encoding: 'utf8', timeout: 120000 })
}

export function promote(env, execute = run) {
    const { IMAGE: image, VERSION_TAG: version, BUILD_DIGEST: digest, TAG_NAMES: names, PLATFORMS: platforms } = env
    assert.match(digest, /^sha256:[a-f0-9]{64}$/)
    assert.match(image, /^ghcr\.io\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/)
    assert.match(version, /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/)
    assert.notEqual(version, 'latest')
    const stable = /^\d+\.\d+\.\d+$/.test(version)
    const tags = stable ? [version, 'latest'] : [version]
    assert.deepEqual(names.split('\n'), tags)
    const source = `${image}@${digest}`
    const tools = (...args) => execute('docker', ['buildx', 'imagetools', ...args])
    const inspect = (ref) => {
        const description = tools('inspect', ref)
        assert.equal(/^Digest:\s+(sha256:[a-f0-9]{64})$/m.exec(description)?.[1], digest, `Unexpected digest for ${ref}`)
        const available = [...description.matchAll(/^\s*Platform:\s+(\S+)/gm)].map((match) => match[1])
        for (const platform of platforms.split(',')) assert.ok(available.includes(platform), `Missing ${platform} in ${ref}`)
    }
    inspect(source)
    for (const tag of tags) {
        if (tag === 'latest') {
            // Retrying an older release must never roll back the default install.
            const refs = execute('git', ['ls-remote', '--refs', '--tags', 'origin', 'v*'])
            const versions = [...refs.matchAll(/refs\/tags\/v(\d+\.\d+\.\d+)$/gm)].map((match) => match[1])
            assert.ok(versions.includes(version) && versions.every((v) => compareSemver(v, version) <= 0), 'Check latest stable tag')
        }
        const ref = `${image}:${tag}`
        tools('create', '--prefer-index=false', '--tag', ref, source)
        inspect(ref)
    }
    return `Verified ${names.split('\n').join(', ')} at ${source} (${platforms})\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const result = promote(process.env)
    console.log(result)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result)
}
