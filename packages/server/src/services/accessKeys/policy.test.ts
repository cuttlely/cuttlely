import {
    authoringConflict,
    missingPolicyPermissions,
    operationAppliesTo,
    readPolicy,
    callerPolicyAllows,
    expiry,
    parseGrants,
    parsePolicy
} from './policy'
import { credentialActive, principalActive } from './credentials'
import { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyCredential } from '../../database/entities/ApiKeyCredential'
import { utcWindows } from './limiter'

describe('access key policy', () => {
    it('starts with no operations or resource grants and cannot accept invented capabilities', () => {
        expect(parsePolicy(undefined).scopes).toEqual([])
        expect(parsePolicy(undefined).allResources).toBe(false)
        expect(parseGrants(undefined)).toEqual([])
        expect(() => parsePolicy({ scopes: ['/api/v1/admin'] })).toThrow()
        expect(() => parseGrants([{ resourceType: 'ADMIN', resourceId: 'one' }])).toThrow()
        expect(parsePolicy({ legacy: true }).legacy).toBeUndefined()
    })
    it('normalizes origins exactly and treats missing Origin explicitly', () => {
        const p = parsePolicy({ origins: ['https://EXAMPLE.com:443'], allowNoOrigin: false })
        expect(callerPolicyAllows(p, 'https://example.com', '127.0.0.1')).toBe(true)
        for (const origin of [undefined, 'https://sub.example.com', 'https://example.com.evil.test', 'null', 'https://example.com/path'])
            expect(callerPolicyAllows(p, origin, '127.0.0.1')).toBe(false)
        expect(() => parsePolicy({ origins: ['https://*.example.com'] })).toThrow()
        expect(callerPolicyAllows(parsePolicy({ origins: ['https://example.com'] }), undefined, '127.0.0.1')).toBe(false)
        expect(callerPolicyAllows(parsePolicy({ origins: ['https://example.com'], allowNoOrigin: true }), undefined, '127.0.0.1')).toBe(
            true
        )
        expect(callerPolicyAllows({ ...parsePolicy({}), ips: ['broken/cidr'] }, undefined, '127.0.0.1')).toBe(false)
    })
    it('accepts IPv4, IPv6 and CIDRs using only the supplied trusted client IP', () => {
        const p = parsePolicy({ ips: ['192.0.2.0/24', '2001:db8::/32'] })
        for (const ip of ['192.0.2.4', '::ffff:192.0.2.4', '2001:db8::1']) expect(callerPolicyAllows(p, undefined, ip)).toBe(true)
        for (const ip of ['198.51.100.1', '2001:db9::1', 'invalid']) expect(callerPolicyAllows(p, undefined, ip)).toBe(false)
        expect(() => parsePolicy({ ips: ['0.0.0.0/33'] })).toThrow()
        expect(() => parsePolicy({ ips: ['127.0.0.1,evil'] })).toThrow()
    })
    it('checks absolute expiry and revocation at the time boundary', () => {
        const at = Date.parse('2026-11-07T00:00:00Z')
        const key = { expiresAt: new Date(at) } as ApiKey
        const credential = { expiresAt: new Date(at), revokedAt: null } as ApiKeyCredential
        expect(principalActive(key, at - 1)).toBe(true)
        expect(principalActive(key, at)).toBe(false)
        expect(credentialActive(credential, at - 1)).toBe(true)
        expect(credentialActive(credential, at)).toBe(false)
        expect(principalActive({ disabledAt: new Date() } as ApiKey)).toBe(false)
        expect(credentialActive({ revokedAt: new Date() } as ApiKeyCredential)).toBe(false)
        expect(expiry(null)).toBeNull()
        expect(() => expiry('2020-01-01T00:00:00Z')).toThrow()
        expect(() => expiry('2030-01-01T00:00:00')).toThrow()
    })
    it('uses UTC calendar boundaries through month and leap-year rollovers', () => {
        const w = utcWindows(Date.parse('2028-02-29T23:59:59.999Z'))
        expect(w.day).toBe('2028-02-29')
        expect(w.month).toBe('2028-02')
        expect(w.dayReset).toBe(Date.parse('2028-03-01T00:00:00Z'))
        expect(w.monthReset).toBe(w.dayReset)
    })
})

it('does not inherit project rights from legacy or wildcard keys', () => {
    const scopes = ['project:read', 'project:write', 'project:check', 'project:publish', 'project:delete', 'project:trace']
    for (const patch of [{ legacy: true }, { allResources: true }]) {
        expect(readPolicy({ ...parsePolicy({ scopes: [...scopes, 'api:read'] }), ...patch }).scopes).toEqual(['api:read'])
    }
    const read = parsePolicy({ scopes: ['project:read'] })
    const dashboard = { resourceType: 'DASHFLOW' as const, resourceId: 'board' }
    expect(missingPolicyPermissions(read, ['chatflows:view'], [dashboard])).toEqual(['project:read needs dashflows:design'])
    expect(
        missingPolicyPermissions(parsePolicy({ scopes: ['project:publish'] }), ['chatflows:view', 'dashflows:design'], [dashboard])
    ).toEqual(['project:publish needs dashflows:publish'])
    expect(authoringConflict(read, [{ resourceType: 'HARNESS_REF', resourceId: 'H' }])).toBeTruthy()
    expect(authoringConflict(parsePolicy({ scopes: ['project:publish', 'project:read'] }), [dashboard])).toBeUndefined()
    expect(
        missingPolicyPermissions(parsePolicy({ scopes: ['project:delete'] }), ['chatflows:view', 'dashflows:design'], [dashboard])
    ).toEqual(['project:delete needs dashflows:publish'])
    expect(authoringConflict(parsePolicy({ scopes: ['project:publish', 'project:delete'] }), [dashboard])).toBeTruthy()
    expect(authoringConflict(parsePolicy({ scopes: ['project:delete', 'project:read'] }), [dashboard])).toBeUndefined()
    expect(operationAppliesTo('project:delete', dashboard)).toBe(true)
    expect(operationAppliesTo('project:delete', { resourceType: 'HARNESS', resourceId: 'H' })).toBe(false)
})

it.each(['chatflow', 'harness', 'dashflow'])('limits project creation to an explicit %s author and tester', (kind) => {
    const scopes = ['project:create:' + kind, 'project:read', 'project:write', 'project:check']
    const policy = parsePolicy({ scopes })
    const references = kind === 'dashflow' ? [{ resourceType: 'HARNESS_REF' as const, resourceId: 'h' }] : []
    const permissions =
        kind === 'dashflow'
            ? ['chatflows:view', 'dashflows:design']
            : ['chatflows:create', 'chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view']
    expect(missingPolicyPermissions(policy, permissions, references)).toEqual([])
    expect(references).toHaveLength(kind === 'dashflow' ? 1 : 0)
    expect(missingPolicyPermissions(policy, permissions.slice(1), references).length).toBeGreaterThan(0)
    for (const extra of [
        'project:publish',
        'draft:write',
        'api:read',
        'predict',
        'project:trace',
        kind === 'dashflow' ? 'project:create:harness' : 'project:create:dashflow'
    ]) {
        expect(authoringConflict(parsePolicy({ scopes: [...scopes, extra] }), references)).toBeTruthy()
    }
    expect(authoringConflict(parsePolicy({ scopes: scopes.slice(0, -1) }), references)).toBeTruthy()
    for (const patch of [{ allResources: true }, { legacy: true }]) {
        expect(authoringConflict({ ...policy, ...patch }, references)).toBeTruthy()
        expect(readPolicy({ ...policy, ...patch }).scopes).toEqual([])
    }
    expect(authoringConflict(policy, [{ resourceType: kind === 'dashflow' ? 'CHATFLOW' : 'DASHFLOW', resourceId: 'foreign' }])).toBeTruthy()
    if (kind === 'dashflow') expect(authoringConflict(policy, [])).toBeTruthy()
})

it('isolates explicit contract access from canvas, release and wildcard grants', () => {
    const grant = parseGrants([{ resourceType: 'HARNESS', resourceId: 'team' }])
    const read = 'project:contract:read'
    const write = 'project:contract:write'
    const reader = parsePolicy({ scopes: [read] })
    const writer = parsePolicy({ scopes: [read, write] })
    const narrow = 'project:contract:narrow'
    expect(authoringConflict(parsePolicy({ scopes: [read, narrow] }), grant)).toBeTruthy()
    const restricted = parsePolicy({ scopes: [read, write, narrow] })
    expect(authoringConflict(restricted, grant)).toBeUndefined()
    expect(missingPolicyPermissions(restricted, ['chatflows:view', 'chatflows:update', 'chatflows:config'], grant)).toContain(
        narrow + ' needs credentials:view'
    )
    const permissions = ['chatflows:view', 'chatflows:update']
    expect(missingPolicyPermissions(reader, permissions, grant)).toEqual([])
    expect(missingPolicyPermissions(writer, permissions, grant)).toContain(write + ' needs chatflows:config')
    expect(missingPolicyPermissions(writer, [...permissions, 'chatflows:config'], grant)).toEqual([])
    for (const scope of ['project:read', 'project:write', 'project:publish', 'project:check', 'harness:run']) {
        expect(authoringConflict(parsePolicy({ scopes: [read, scope] }), grant)).toBeTruthy()
    }
    expect(authoringConflict(parsePolicy({ scopes: [write] }), grant)).toBeTruthy()
    expect(authoringConflict(writer, [{ resourceType: 'CHATFLOW', resourceId: 'chat' }])).toBeTruthy()
    expect(readPolicy({ ...writer, legacy: true }).scopes).toEqual([])
    expect(readPolicy({ ...writer, allResources: true }).scopes).toEqual([])
})
