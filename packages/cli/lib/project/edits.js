import { isDeepStrictEqual } from 'node:util'
import { CliError } from '../remote.js'

const unsafe = new Set(['__proto__', 'constructor', 'prototype'])
const pointer = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1')
const object = (value) => value !== null && typeof value === 'object'

// Return JSON pointers, never the contents of a prompt, binding or credential slot.
export function diff(before, after) {
    let count = 0
    const paths = []
    function walk(a, b, path) {
        if (a === b) return
        if (object(a) && object(b) && Array.isArray(a) === Array.isArray(b)) {
            for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
                walk(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined, path + '/' + pointer(key))
            }
        } else {
            count++
            if (paths.length < 200) paths.push(path)
        }
    }
    walk(before, after, '')
    return { count, paths, truncated: count > paths.length }
}

// A deliberately small subset of RFC 6902. Apply in memory and only write
// after the final graph, references and all secret checks have passed.
export function patch(document, ops) {
    if (!Array.isArray(ops) || !ops.length || ops.length > 256)
        throw new CliError('invalid_patch', 'Provide an array of 1 to 256 JSON Patch operations.')
    for (const [index, item] of ops.entries()) {
        const fail = (reason) => {
            throw new CliError('invalid_patch', 'Operation ' + (index + 1) + ' ' + reason)
        }
        const { op, path } = item ?? {}
        if (
            !['add', 'replace', 'remove', 'test'].includes(op) ||
            typeof path !== 'string' ||
            !path.startsWith('/') ||
            path.length > 4096 ||
            /~(?![01])/.test(path) ||
            Object.hasOwn(item, 'value') !== (op !== 'remove') ||
            Object.keys(item).some((key) => !['op', 'path', 'value'].includes(key))
        )
            fail('requires add, replace, remove or test at a non-root JSON pointer.')
        let parent = document
        const parts = path
            .slice(1)
            .split('/')
            .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))
        if (parts.length > 40 || parts.some((key) => unsafe.has(key))) fail('has an unsafe path.')
        for (const [i, key] of parts.entries()) {
            const last = i === parts.length - 1
            const insert = last && op === 'add'
            if (!object(parent) || (!insert && !Object.hasOwn(parent, key))) fail('targets a missing property.')
            const array = Array.isArray(parent)
            const pos = key === '-' && insert && array ? parent.length : key
            if (array && (!/^(0|[1-9]\d*)$/.test(pos) || Number(pos) > parent.length)) fail('requires a valid array index.')
            if (!last) parent = parent[key]
            else if (op === 'test') {
                if (!isDeepStrictEqual(parent[key], item.value)) fail('failed the precondition. Inspect the current file.')
            } else if (op === 'remove') {
                if (array) parent.splice(Number(pos), 1)
                else delete parent[key]
            } else if (array && insert) parent.splice(Number(pos), 0, item.value)
            else parent[key] = item.value
        }
    }
}
