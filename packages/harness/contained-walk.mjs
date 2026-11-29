import fs from 'node:fs'
import path from 'node:path'
import { dataRoot, hermesHome } from './paths.mjs'

const NOFOLLOW = fs.constants.O_NOFOLLOW || 0
const DIR_FLAGS = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | NOFOLLOW

function profilesRoot() {
    return path.join(hermesHome(), 'profiles')
}

function workspacesRoot() {
    return path.join(dataRoot(), 'workspaces')
}

function containmentRoot(file) {
    const resolved = path.resolve(file)
    for (const root of [profilesRoot(), workspacesRoot()]) {
        const base = path.resolve(root)
        if (resolved === base || resolved.startsWith(base + path.sep)) return base
    }
    return null
}

// Every component from the filesystem root down to dir. A link above the hermes home is in this list.
export function ancestorPaths(dir) {
    const root = containmentRoot(dir)
    if (!root) return null
    const resolved = path.resolve(dir)
    const relToRoot = path.relative(root, resolved)
    if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) return null
    const fsRoot = path.parse(resolved).root
    const rel = path.relative(fsRoot, resolved)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
    const paths = [fsRoot]
    let cursor = fsRoot
    for (const part of rel.split(path.sep)) {
        if (!part || part === '.' || part === '..') return null
        cursor = path.join(cursor, part)
        paths.push(cursor)
    }
    return paths
}

function closeFds(fds) {
    for (let i = fds.length - 1; i >= 0; i -= 1) {
        try {
            fs.closeSync(fds[i])
        } catch {
            // Already closed.
        }
    }
}

function fdPath(dirFd, name) {
    // An absolute path opened after the parent was checked still walks every ancestor.
    // Without a descriptor path, or without O_NOFOLLOW, that walk can follow a link.
    if (process.platform !== 'linux' || !fs.constants.O_NOFOLLOW) return null
    return `/proc/self/fd/${dirFd}/${name}`
}

// Opens dir from the filesystem root. A missing component or a link returns null and the link stays put.
function openDirQuiet(dir) {
    const paths = ancestorPaths(dir)
    if (!paths) return null
    const fds = []
    try {
        let dirFd
        try {
            dirFd = fs.openSync(paths[0], DIR_FLAGS)
        } catch (error) {
            if (error?.code === 'ENOENT' || error?.code === 'ELOOP' || error?.code === 'EEXIST') return null
            throw error
        }
        fds.push(dirFd)
        for (let i = 1; i < paths.length; i += 1) {
            const part = path.basename(paths[i])
            if (!part || part === '.' || part === '..') {
                closeFds(fds)
                return null
            }
            const via = fdPath(dirFd, part)
            if (!via) {
                closeFds(fds)
                return null
            }
            let next
            try {
                next = fs.openSync(via, DIR_FLAGS)
            } catch (error) {
                closeFds(fds)
                if (error?.code === 'ENOENT' || error?.code === 'ELOOP' || error?.code === 'EEXIST' || error?.code === 'ENOTDIR')
                    return null
                throw error
            }
            fds.push(next)
            dirFd = next
            if (fs.fstatSync(dirFd).isSymbolicLink()) {
                closeFds(fds)
                return null
            }
        }
        return { fd: dirFd, fds }
    } catch (error) {
        closeFds(fds)
        throw error
    }
}

export function listDirNoFollow(dir) {
    const opened = openDirQuiet(dir)
    if (!opened) return null
    try {
        if (!fdPath(opened.fd, '.')) return null
        const entries = fs.readdirSync(`/proc/self/fd/${opened.fd}`)
        // Hermes deletion markers are infrastructure, never profiles for listing, ingest or cleanup.
        return path.resolve(dir) === path.resolve(profilesRoot()) ? entries.filter((entry) => entry !== '.deleted') : entries
    } finally {
        closeFds(opened.fds)
    }
}

export function readFileNoFollow(file, maxBytes) {
    const parent = path.dirname(path.resolve(file))
    const opened = openDirQuiet(parent)
    if (!opened) return null
    const fds = opened.fds
    try {
        const base = path.basename(file)
        if (!base || base === '.' || base === '..') return null
        const via = fdPath(opened.fd, base)
        if (!via) return null
        let fileFd
        try {
            fileFd = fs.openSync(via, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | NOFOLLOW)
        } catch (error) {
            if (error?.code === 'ENOENT' || error?.code === 'ELOOP' || error?.code === 'EEXIST') return null
            throw error
        }
        fds.push(fileFd)
        const stat = fs.fstatSync(fileFd)
        if (!stat.isFile()) return null
        if (maxBytes === undefined) return fs.readFileSync(fileFd, 'utf8')
        if (stat.size > maxBytes) return null
        // Read at most the observed size plus one, even if an operator is replacing the file.
        const buffer = Buffer.alloc(stat.size + 1)
        let offset = 0
        while (offset < buffer.length) {
            const count = fs.readSync(fileFd, buffer, offset, buffer.length - offset, null)
            if (!count) break
            offset += count
        }
        return offset === stat.size ? buffer.toString('utf8', 0, offset) : null
    } finally {
        closeFds(fds)
    }
}
