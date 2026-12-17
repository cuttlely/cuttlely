#!/usr/bin/env node
/**
 * Copy node icon assets (*.jpg, *.png, *.svg) from nodes/ into dist/nodes/,
 * preserving relative paths. Run from a package directory (process.cwd()).
 *
 * Matches the prior build-step icon copy on this tree: lowercase extensions
 * only, no dotfiles, no directory symlink traversal. Symlink files whose names
 * match are copied as regular files (content of the target).
 */
import fs from 'node:fs'
import path from 'node:path'

const SRC = 'nodes'
const DEST = 'dist/nodes'
const EXTENSIONS = ['.jpg', '.png', '.svg']

function isIconFile(name) {
    return EXTENSIONS.some((ext) => name.endsWith(ext))
}

function copyIcons(srcDir, destDir, relative = '') {
    let entries
    try {
        entries = fs.readdirSync(srcDir, { withFileTypes: true })
    } catch (err) {
        if (err && err.code === 'ENOENT') {
            return
        }
        throw err
    }

    for (const entry of entries) {
        if (entry.name.startsWith('.')) {
            continue
        }

        const srcPath = path.join(srcDir, entry.name)
        const relPath = relative ? path.join(relative, entry.name) : entry.name

        if (entry.isSymbolicLink()) {
            let stat
            try {
                stat = fs.statSync(srcPath)
            } catch {
                continue
            }
            if (stat.isDirectory()) {
                continue
            }
            if (stat.isFile() && isIconFile(entry.name)) {
                const destPath = path.join(destDir, relPath)
                fs.mkdirSync(path.dirname(destPath), { recursive: true })
                fs.copyFileSync(srcPath, destPath)
            }
            continue
        }

        if (entry.isDirectory()) {
            copyIcons(srcPath, destDir, relPath)
            continue
        }

        if (entry.isFile() && isIconFile(entry.name)) {
            const destPath = path.join(destDir, relPath)
            fs.mkdirSync(path.dirname(destPath), { recursive: true })
            fs.copyFileSync(srcPath, destPath)
        }
    }
}

copyIcons(path.resolve(process.cwd(), SRC), path.resolve(process.cwd(), DEST))
