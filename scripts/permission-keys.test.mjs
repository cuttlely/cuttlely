import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import {
    documentedPermissionKeys,
    permissionKeyDiff,
    permissionKeys,
    permissionLiteralProblems,
    readGuideKeys,
    readPermissionLiteralProblems
} from './permission-keys.mjs'
import { documentedRouteChecks, readGuideRouteMismatches, routeCheckMismatches } from './permission-routes.mjs'

describe('roles and permissions guide', () => {
    it('lists the same permission keys the server and the UI define', () => {
        const diff = permissionKeyDiff(permissionKeys(), readGuideKeys())
        assert.deepEqual(
            diff,
            { missingFromDoc: [], missingFromCode: [], duplicateDocKeys: [] },
            `permission keys differ\nonly in code: ${diff.missingFromDoc.join(', ')}\nonly in the guide: ${diff.missingFromCode.join(', ')}`
        )
    })

    it('fails when a key is added or removed on only one side', () => {
        const diff = permissionKeyDiff(['chatflows:view', 'tools:view'], ['chatflows:view', 'tools:export'])
        assert.deepEqual(diff.missingFromDoc, ['tools:view'])
        assert.deepEqual(diff.missingFromCode, ['tools:export'])
        assert.deepEqual(diff.duplicateDocKeys, [])
    })

    it('fails when a listed route does not declare that permission', () => {
        const problems = routeCheckMismatches(
            [{ key: 'chatflows:view', method: 'GET', path: '/api/v1/tools' }],
            [{ method: 'GET', path: '/api/v1/tools', keys: ['tools:view'] }]
        )
        assert.equal(problems.length, 1)
        assert.match(problems[0], /chatflows:view: GET \/api\/v1\/tools checks tools:view/)
    })

    it('checks every API route named in the permission table', () => {
        const documented = documentedRouteChecks(
            ['## Permission keys', '', '| `tools:view` | Open tools. | `/tools` | `GET /api/v1/tools` |', ''].join('\n')
        )
        assert.deepEqual(documented, [{ key: 'tools:view', method: 'GET', path: '/api/v1/tools' }])
        const problems = readGuideRouteMismatches()
        assert.deepEqual(problems, [], problems.join('\n'))
    })

    it('distinguishes a relative Dashflows module path from a dotted permission in the same source', () => {
        const source = "const mod = await loadHarness('./dashflows.mjs')\nrequirePermission('dashflows.design')"
        const problems = permissionLiteralProblems(source, { catalog: ['dashflows:design'], prefixes: ['dashflows'] })
        assert.deepEqual(problems, ['dashflows.design uses a dot; permission keys use a colon'])
    })

    it('fails when a permission literal is not in the catalog', () => {
        const catalog = new Set(['chatflows:create', 'agentflows:create'])
        const prefixes = new Set(['chatflows', 'agentflows'])
        const dotted = permissionLiteralProblems("hasPermission('chatflows:create,agentflows.create')", {
            catalog,
            outside: [],
            prefixes
        })
        assert.equal(dotted.length, 1)
        assert.match(dotted[0], /agentflows\.create uses a dot/)
        const unknown = permissionLiteralProblems("requirePermission('nope:view')", { catalog, outside: [], prefixes })
        assert.deepEqual(unknown, ['nope:view is not in the permission catalog'])
        const known = permissionLiteralProblems("permission={'agentflows:create'}", { catalog, outside: [], prefixes })
        assert.deepEqual(known, [])
        const live = readPermissionLiteralProblems()
        assert.deepEqual(live, [], live.join('\n'))
    })

    it('ignores the harness test double under the server source tree', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-keys-'))
        try {
            const server = path.join(root, 'packages', 'server', 'src')
            fs.mkdirSync(path.join(server, 'database'), { recursive: true })
            fs.mkdirSync(path.join(server, 'identity'), { recursive: true })
            fs.mkdirSync(path.join(server, 'services', 'harnesses', 'harness'), { recursive: true })
            fs.mkdirSync(path.join(root, 'packages', 'ui', 'src'), { recursive: true })
            fs.writeFileSync(path.join(server, 'database', 'identitySchema.ts'), '')
            fs.writeFileSync(path.join(server, 'identity', 'permissionsCatalog.ts'), '')
            fs.writeFileSync(
                path.join(server, 'services', 'harnesses', 'harness', 'gateway.mjs'),
                "export function start() { requirePermission('nope:view') }\n"
            )
            fs.writeFileSync(path.join(server, 'real.ts'), "requirePermission('chatflows:view')\n")
            const problems = readPermissionLiteralProblems(root)
            assert.equal(
                problems.some((item) => item.includes('harness/gateway.mjs')),
                false,
                problems.join('\n')
            )
            assert.ok(
                problems.some((item) => item.includes('real.ts') && item.includes('chatflows:view')),
                problems.join('\n')
            )
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })

    it('fails when a helper constant, a template expansion, or a spread array is not in the catalog', () => {
        const catalog = new Set(['chatflows:view', 'chatflows:update', 'agentflows:view', 'agentflows:update'])
        const prefixes = new Set(['chatflows', 'agentflows'])
        const options = { catalog, outside: [], prefixes }
        const helper = permissionLiteralProblems("export const SAVE = 'chatflows:typo';", options)
        assert.deepEqual(helper, ['chatflows:typo is not in the permission catalog'])
        const template = permissionLiteralProblems(
            "function permissionFor(action: 'view' | 'typo') { return `agentflows:${action}`; }",
            options
        )
        assert.ok(
            template.some((item) => item === 'agentflows:typo is not in the permission catalog'),
            template.join('\n')
        )
        const spread = permissionLiteralProblems("const needed = ['chatflows:typo'];\nrequireAnyPermission(...needed)", options)
        assert.ok(
            spread.some((item) => item === 'chatflows:typo is not in the permission catalog'),
            spread.join('\n')
        )
        const noSemiConst = permissionLiteralProblems("export const CHATFLOW_UPDATE = 'chatflows:typo'\n", options)
        assert.deepEqual(noSemiConst, ['chatflows:typo is not in the permission catalog'])
        const noSemiReturn = permissionLiteralProblems("function templateUsePermission() {\n    return 'agentflows:typo'\n}\n", options)
        assert.deepEqual(noSemiReturn, ['agentflows:typo is not in the permission catalog'])
    })

    it('reads keys from the permission table', () => {
        const markdown = [
            '# Guide',
            '',
            'Mention `not:akey` in prose.',
            '',
            '## Permission keys',
            '',
            '| Key | Allows |',
            '| --- | --- |',
            '| `roles:manage` | Open Roles. |',
            ''
        ].join('\n')
        assert.deepEqual(documentedPermissionKeys(markdown), ['roles:manage'])
    })
})
