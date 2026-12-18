jest.mock('@langchain/community/document_loaders/web/cheerio', () => ({
    CheerioWebBaseLoader: class MockCheerioWebBaseLoader {
        url: string
        params: Record<string, unknown>

        constructor(url: string, params: Record<string, unknown> = {}) {
            this.url = url
            this.params = params
        }

        async load() {
            return [{ pageContent: 'Hello from page', metadata: { source: this.url, selector: this.params.selector } }]
        }

        static async imports() {
            return { load: () => ({}) }
        }
    }
}))

jest.mock('../../../src/httpSecurity', () => ({
    checkDenyList: jest.fn(async () => undefined),
    secureFetch: jest.fn(async () => {
        throw new Error('network fetch must not run in Cheerio unit tests')
    })
}))

const { nodeClass: Cheerio_DocumentLoaders } = require('./Cheerio')
const { NodeHtmlMarkdown } = require('node-html-markdown')
import { INodeData } from '../../../src/Interface'

function createNodeData(inputs: Record<string, unknown>, output = 'document'): INodeData {
    return {
        id: 'cheerio-test',
        label: 'Cheerio Web Scraper',
        name: 'cheerioWebScraper',
        type: 'Document',
        icon: 'cheerio.svg',
        version: 2.0,
        category: 'Document Loaders',
        baseClasses: ['Document'],
        inputs,
        outputs: { output }
    }
}

const options = {
    orgId: 'test-org',
    logger: { info: jest.fn(), error: jest.fn() }
}

describe('Cheerio_DocumentLoaders selector validation', () => {
    let node: InstanceType<typeof Cheerio_DocumentLoaders>

    beforeEach(() => {
        jest.clearAllMocks()
        node = new Cheerio_DocumentLoaders()
    })

    it('accepts a valid CSS selector via the real css-what parse path', async () => {
        const nodeData = createNodeData({
            url: 'https://example.com/page',
            selector: 'div.content'
        })

        const docs = await node.init(nodeData, '', options)

        expect(Array.isArray(docs)).toBe(true)
        expect(docs.length).toBeGreaterThan(0)
        expect(docs[0].pageContent).toContain('Hello from page')
        expect(docs[0].metadata.selector).toBe('div.content')
    })

    it('rejects an invalid CSS selector via the real css-what parse path', async () => {
        const nodeData = createNodeData({
            url: 'https://example.com/page',
            selector: 'div['
        })

        await expect(node.init(nodeData, '', options)).rejects.toThrow(/Expected name/)
    })
})

describe('node-html-markdown HTML-to-Markdown (css-select → css-what)', () => {
    it('converts HTML to Markdown using the real parser stack', () => {
        const html = '<h1>Hello</h1><p>World <strong>bold</strong></p><ul><li>one</li><li>two</li></ul>'
        const markdown = NodeHtmlMarkdown.translate(html)

        expect(markdown).toContain('# Hello')
        expect(markdown).toContain('World **bold**')
        expect(markdown).toMatch(/\*\s+one/)
        expect(markdown).toMatch(/\*\s+two/)
    })
})
