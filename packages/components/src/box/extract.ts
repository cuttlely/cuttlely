import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { CSVLoader } from '@langchain/community/document_loaders/fs/csv'
import { DocxLoader } from '@langchain/community/document_loaders/fs/docx'
import { PDFLoader } from '@langchain/community/document_loaders/fs/pdf'
import { BoxOperationError } from './errors'
import { BOX_BINARY_EXTENSIONS, BOX_MESSAGES } from './messages'
import { defaultTextExtractor } from './operations'
import { LoadOfSheet } from '../../nodes/documentloaders/MicrosoftExcel/ExcelLoader'
import { PowerpointLoader } from '../../nodes/documentloaders/MicrosoftPowerpoint/PowerpointLoader'
import { BoxItem, extensionOf } from './types'

async function joinedText(docs: { pageContent?: string }[]): Promise<string> {
    const text = docs
        .map((doc) => (typeof doc?.pageContent === 'string' ? doc.pageContent : ''))
        .filter((part) => part.trim())
        .join('\n')
    if (!text.trim()) throw new BoxOperationError('unreadable', BOX_MESSAGES.unreadable)
    return text
}

async function loadTemp(item: BoxItem, bytes: Buffer): Promise<string> {
    const ext = extensionOf(item.name)
    const tempFilePath = path.join(os.tmpdir(), `box-read-${randomBytes(8).toString('hex')}.${ext}`)
    await fs.writeFile(tempFilePath, bytes)
    try {
        if (ext === 'pdf') {
            const loader = new PDFLoader(tempFilePath, {
                // The community loader expects this pdf.js build.
                // @ts-ignore
                pdfjs: () => import('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js')
            })
            return joinedText(await loader.load())
        }
        if (ext === 'docx') return joinedText(await new DocxLoader(tempFilePath).load())
        if (ext === 'xlsx') return joinedText(await new LoadOfSheet(tempFilePath).load())
        if (ext === 'pptx') return joinedText(await new PowerpointLoader(tempFilePath).load())
        if (ext === 'csv') return joinedText(await new CSVLoader(tempFilePath).load())
        throw new BoxOperationError('unsupported', BOX_MESSAGES.unsupported)
    } catch (error) {
        if (error instanceof BoxOperationError) throw error
        throw new BoxOperationError('unreadable', BOX_MESSAGES.unreadable)
    } finally {
        await fs.unlink(tempFilePath).catch(() => undefined)
    }
}

export async function extractBoxText(item: BoxItem, bytes: Buffer): Promise<string> {
    const ext = extensionOf(item.name)
    if (!BOX_BINARY_EXTENSIONS.includes(ext) && ext !== 'csv') return defaultTextExtractor(item, bytes)
    return loadTemp(item, bytes)
}
