import fs from 'fs'
import path from 'path'

import { STARTER_TEMPLATES, starterUse, starterTarget, BUILD_CHOICES, GLOSSARY, HARNESS_LABEL, chooserIsOpen } from './buildChoices'

describe('build choices', () => {
    it('maps each beginner outcome to the existing canvas', () => {
        expect(BUILD_CHOICES.map((choice) => [choice.outcome, choice.product, choice.createPath])).toEqual([
            ['Agent team', 'Harness', '/harnesscanvas'],
            ['Chat / simple AI app', 'Chatflow', '/canvas'],
            ['Workflow / automation', 'Agentflow', '/v2/agentcanvas'],
            ['Knowledge / data pipeline', 'ETL', '/etlcanvas']
        ])
    })

    it('keeps the harness gloss on the harness choice', () => {
        expect(BUILD_CHOICES.find((choice) => choice.id === 'harness').label).toBe(HARNESS_LABEL)
        expect(HARNESS_LABEL).toBe('Harness · Agent Team')
    })

    it('keeps import and credentials in the names panel', () => {
        const names = GLOSSARY.map(([name]) => name)
        expect(names).toEqual(['Harnesses', 'Chatflows', 'Agentflows', 'Import', 'Credentials'])
        const importLine = GLOSSARY.find(([name]) => name === 'Import')[1]
        expect(importLine).toMatch(/Import Cuttlely JSON/)
        expect(importLine).toMatch(/Load Cuttlely JSON/)
        expect(importLine).toMatch(/compatible Flowise exports/)
        expect(importLine).toMatch(/Langflow/)
        expect(importLine).toMatch(/not supported yet/)
    })

    it('stays open on an empty list after hide, and stays hidden once a list has items', () => {
        expect(chooserIsOpen({ dismissed: false, pinned: false })).toBe(true)
        expect(chooserIsOpen({ dismissed: true, pinned: false })).toBe(false)
        expect(chooserIsOpen({ dismissed: true, pinned: true })).toBe(true)
    })
})

describe('starter choices', () => {
    it('every starter template ships with the server', () => {
        const root = path.join(__dirname, '../../../../..')
        for (const starter of Object.values(STARTER_TEMPLATES).flat()) {
            if (['Chatflow', 'AgentflowV2'].includes(starter.type)) {
                const folder = starter.type === 'Chatflow' ? 'chatflows' : 'agentflowsv2'
                expect(fs.existsSync(path.join(root, 'packages/server/marketplaces', folder, starter.templateName + '.json'))).toBe(true)
            } else {
                const folder = path.join(root, 'samples', starter.type === 'Harness' ? 'harnesses' : 'etl')
                const suffix = starter.type === 'Harness' ? '.canvas.json' : '.pipeline.json'
                const names = fs
                    .readdirSync(folder)
                    .filter((file) => file.endsWith(suffix))
                    .map((file) => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')).name)
                expect(names).toContain(starter.templateName)
            }
        }
    })

    it('starters say what they do and what they need', () => {
        expect(Object.keys(STARTER_TEMPLATES)).toEqual(BUILD_CHOICES.map((choice) => choice.id))
        for (const starter of Object.values(STARTER_TEMPLATES).flat()) {
            expect(starter.does.length).toBeGreaterThan(0)
            expect(starter.needs.length).toBeGreaterThan(0)
            expect(starterTarget(starterUse(starter)).starter).toEqual(starter)
        }
    })

    it('starterTarget maps a use value to the canvas and permission', () => {
        expect(starterTarget('Harness:Calculator Harness')).toMatchObject({
            kind: 'harness',
            createPath: '/harnesscanvas',
            permission: 'chatflows:create'
        })
        expect(starterTarget('AgentflowV2:Translator')).toMatchObject({
            kind: 'agentflow',
            createPath: '/v2/agentcanvas',
            permission: 'agentflows:create'
        })
        expect(starterTarget('unknown')).toBeNull()
        expect(starterTarget(null)).toBeNull()
    })
})

it('chatflow starter cards name the supported providers for automatic model selection', () => {
    for (const starter of STARTER_TEMPLATES.chatflow) {
        expect(starter.needs).toContain(
            'A chat model credential for OpenAI, Anthropic, xAI, Google Gemini, Mistral, Groq, DeepSeek or OpenRouter.'
        )
        expect(starter.needs).toContain('If you have no OpenAI key, it can switch to another listed provider you have a key for.')
    }
})
