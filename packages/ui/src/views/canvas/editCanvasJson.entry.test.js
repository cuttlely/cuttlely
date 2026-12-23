import fs from 'fs'
import path from 'path'

const read = (relative) => fs.readFileSync(path.join(__dirname, relative), 'utf8')

describe('Edit JSON editor entry points', () => {
    test('both shared-header editors pass live JSON callbacks', () => {
        const classic = read('index.jsx')
        const workflow = read('../agentflowsv2/Canvas.jsx')
        for (const source of [classic, workflow]) {
            expect(source).toContain('getEditableCanvasJson={getEditableCanvasJson}')
            expect(source).toContain('onApplyEditedCanvas={onApplyEditedCanvas}')
            expect(source).toContain('serializeEditableCanvas')
            expect(source).toContain('onApplyCanvas={applyCanvasText}')
        }
        expect(classic).toContain("kind === 'agentcanvas'")
        expect(classic).toContain("kind === 'harnesscanvas'")
        expect(classic).toContain("kind === 'etlcanvas'")
        expect(classic).toContain('onBeforeEditJson={reviewQueryLabBeforeEditJson}')
        expect(workflow).toContain('isAgentflowV2={true}')
        expect(workflow).toContain('{ workflow: true }')
        expect(classic).toContain('pasteEventTargetsEditJsonDialog')
        expect(workflow).toContain('pasteEventTargetsEditJsonDialog')
        expect(classic).toContain('editJsonDirty')
        expect(workflow).toContain('editJsonDirty')
        expect(classic).toContain('onEditJsonDirtyChange={setEditJsonDirty}')
        expect(workflow).toContain('onEditJsonDirtyChange={setEditJsonDirty}')
    })

    test('local apply marks dirty and does not reuse saved-canvas applyCanvasText', () => {
        const classic = read('index.jsx')
        const workflow = read('../agentflowsv2/Canvas.jsx')
        const applyEdited = (source) =>
            source.slice(source.indexOf('const onApplyEditedCanvas'), source.indexOf('const onApplyEditedCanvas') + 700)
        for (const source of [classic, workflow]) {
            const block = applyEdited(source)
            expect(block).toContain('setDirty()')
            expect(block).not.toContain('REMOVE_DIRTY')
            expect(block).not.toContain('draftSave.record')
            expect(block).not.toContain('handleSaveFlow')
        }
        expect(classic).toContain('dispatch({ type: REMOVE_DIRTY })')
        expect(workflow).toContain('dispatch({ type: REMOVE_DIRTY })')
    })

    test('marketplace previews stay read-only and do not use the shared editor header', () => {
        const marketplace = read('../marketplaces/MarketplaceCanvas.jsx')
        const marketplaceHeader = read('../marketplaces/MarketplaceCanvasHeader.jsx')
        const workflowPreview = read('../agentflowsv2/MarketplaceCanvas.jsx')
        expect(marketplace).toContain('MarketplaceCanvasHeader')
        expect(marketplace).toContain('nodesDraggable={false}')
        expect(marketplace).toContain('readOnly: true')
        expect(marketplaceHeader).not.toContain('Edit JSON')
        expect(workflowPreview).toContain('MarketplaceCanvasHeader')
        expect(workflowPreview).toContain('readOnly: true')
        expect(read('CanvasHeader.jsx')).toContain('Edit JSON')
        expect(read('CanvasHeader.jsx')).toContain('onApplyEditedCanvas')
    })

    test('Dashflow JSON editing stays on its own dialog', () => {
        const dashflow = fs.readFileSync(path.join(__dirname, '../dashflows/DashboardJson.jsx'), 'utf8')
        expect(dashflow).toContain('Edit dashboard JSON')
        expect(dashflow).toContain('Check JSON')
        expect(dashflow).not.toContain('EditCanvasJsonDialog')
    })
})
