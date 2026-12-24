import express from 'express'
import request from 'supertest'
import { cliBrowserOnly, cliSessionPath } from './cliBoundary'
import { isSetupDocumentPath } from '../../identity/sessionGuard'

describe('CLI browser approval', () => {
    const app = express()
    app.use((req, res, next) => {
        if (req.get('test-user')) Object.assign(req, { user: { id: 'user', activeWorkspaceId: 'workspace' }, cuttlelyIdentity: true })
        next()
    })
    app.post('/approve', cliBrowserOnly, (_, res) => res.sendStatus(204))
    const approve = () => request(app).post('/approve').set('Host', 'studio.example.test').set('x-request-from', 'internal').send({})
    it('requires a first-party interactive browser session', async () => {
        const origin = 'https://studio.example.test'
        await approve().set('Origin', origin).expect(403)
        await approve().set('test-user', '1').set('Origin', origin).expect(204)
        await approve().set('test-user', '1').set('Origin', origin).set('Authorization', 'Bearer example').expect(403)
        await approve().set('test-user', '1').set('Origin', origin).set('Sec-Fetch-Site', 'cross-site').expect(403)
        await approve().set('test-user', '1').set('Origin', origin).unset('x-request-from').expect(403)
        for (const bad of [
            'null',
            'https://studio.example.test.evil.test',
            'http://studio.example.test',
            'https://studio.example.test:8080'
        ]) {
            await approve().set('test-user', '1').set('Origin', bad).expect(403)
        }
    })
    it('protects login from embedding and excludes unrelated routes', () => {
        expect(isSetupDocumentPath('/cli-login/?challenge=abc')).toBe(true)
        expect(isSetupDocumentPath('/cli-login-demo')).toBe(false)
        const root = '/api/v1/projects/harness/00000000-0000-4000-8000-000000000000'
        for (const [verb, suffix] of [
            ['GET', 'state'],
            ['GET', 'discovery'],
            ['POST', 'plan'],
            ['PUT', 'draft']
        ])
            expect(cliSessionPath(verb, root + '/' + suffix)).toBe(true)
        for (const suffix of ['publish', 'checks', 'create', 'plan/evasion', 'state/extra'])
            expect(cliSessionPath('POST', root + '/' + suffix)).toBe(false)
        const dashboard = '/api/v1/projects/dashflow/00000000-0000-4000-8000-000000000000'
        expect(cliSessionPath('GET', dashboard + '/lifecycle')).toBe(false)
        expect(cliSessionPath('POST', dashboard + '/archive')).toBe(false)
        expect(cliSessionPath('DELETE', dashboard)).toBe(false)
        expect(cliSessionPath('GET', '/api/v1/verify/apikey/cli-session')).toBe(true)
        expect(cliSessionPath('DELETE', '/api/v1/verify/apikey/cli-session')).toBe(true)
        expect(cliSessionPath('GET', '/api/v1/apikey/cli-options')).toBe(false)
        expect(cliSessionPath('GET', '/api/v1/chatflows')).toBe(false)
    })
})
