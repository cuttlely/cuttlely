import {
    QUERY_LAB_APPLIED_DASHFLOWS,
    QUERY_LAB_APPLIED_SAVE_LIVE,
    QUERY_LAB_APPLIED_SAVE_PUBLISH,
    QUERY_LAB_CONTRACT_EXPLAIN,
    QUERY_LAB_INHERITED_EXPLAIN,
    QUERY_LAB_LIST_PATH,
    QUERY_LAB_MAPPING_EXPLAIN,
    QUERY_LAB_NO_SPECIALIST,
    QUERY_LAB_ORDERED_PATH,
    QUERY_LAB_ORDERED_PATH_LIVE_SAVE,
    QUERY_LAB_PUBLISH_HINT,
    QUERY_LAB_SCOPE_EXPLAIN,
    QUERY_LAB_UPDATE_PERMISSION,
    queryLabAppliedSavePublish,
    queryLabCanvasPath,
    queryLabMissingReason,
    queryLabOrderedPath,
    queryLabPublishHint,
    queryLabRequestedFromSearch,
    queryLabSaveUpdatesLive
} from './copy'

describe('Query Lab novice copy', () => {
    test('names the ordered path and the three terms a novice meets', () => {
        expect(QUERY_LAB_ORDERED_PATH).toBe('Choose a specialist, tick the tables it may read, then review, apply, save and publish.')
        expect(QUERY_LAB_MAPPING_EXPLAIN).toMatch(/Apply changes writes it to the agent team/)
        expect(QUERY_LAB_SCOPE_EXPLAIN).toMatch(/tables one specialist is allowed to read/)
        expect(QUERY_LAB_SCOPE_EXPLAIN).toMatch(/managed scope, an empty selection means that specialist may read nothing/)
        expect(QUERY_LAB_SCOPE_EXPLAIN).toMatch(/older unrestricted connection/)
        expect(QUERY_LAB_CONTRACT_EXPLAIN).toMatch(/does not grant table access/)
        expect(QUERY_LAB_INHERITED_EXPLAIN).toMatch(/saved table list/)
        expect(QUERY_LAB_LIST_PATH).toMatch(/Canvas \| Query Lab/)
        expect(QUERY_LAB_NO_SPECIALIST).toMatch(/does not create a specialist unless you ask/)
    })

    test('says what is missing before Query Lab can open', () => {
        expect(queryLabMissingReason({ saved: false })).toMatch(/Save this harness first/)
        expect(queryLabMissingReason({ saved: true, enabled: false, specialistCount: 1 })).toMatch(/Set up Query Lab/)
        expect(queryLabMissingReason({ saved: true, enabled: false, specialistCount: 0 })).toMatch(/add a specialist/)
        expect(queryLabMissingReason({ saved: true, enabled: true, specialistCount: 0 })).toBe(QUERY_LAB_NO_SPECIALIST)
        expect(queryLabMissingReason({ saved: true, enabled: true, specialistCount: 2 })).toBe('')
    })

    test('builds a harness canvas path that can open Query Lab', () => {
        expect(queryLabCanvasPath('abc 1')).toBe('/harnesscanvas/abc%201')
        expect(queryLabCanvasPath('abc 1', { openLab: true })).toBe('/harnesscanvas/abc%201?studio=queryLab')
        expect(queryLabRequestedFromSearch('?studio=queryLab')).toBe(true)
        expect(queryLabRequestedFromSearch('')).toBe(false)
    })

    test('says changing Query Lab needs update permission', () => {
        expect(QUERY_LAB_UPDATE_PERMISSION).toBe('Changing Query Lab needs update permission.')
    })

    test('keeps save and publish clear and qualifies Dashflows for PostgreSQL', () => {
        expect(QUERY_LAB_APPLIED_SAVE_PUBLISH).toMatch(/Save the harness/)
        expect(QUERY_LAB_APPLIED_SAVE_PUBLISH).toMatch(/publish from the header so Live uses the saved tables/)
        expect(QUERY_LAB_APPLIED_SAVE_PUBLISH).not.toMatch(/Dashflows/)
        expect(queryLabAppliedSavePublish()).toBe(QUERY_LAB_APPLIED_SAVE_PUBLISH)
        expect(queryLabAppliedSavePublish({ postgresSource: true })).toBe(
            `${QUERY_LAB_APPLIED_SAVE_PUBLISH} ${QUERY_LAB_APPLIED_DASHFLOWS}`
        )
        expect(QUERY_LAB_APPLIED_DASHFLOWS).toMatch(/eligible PostgreSQL source after team-dataset approval/)
        expect(queryLabAppliedSavePublish({ postgresSource: true })).not.toMatch(/Live and Dashflows use the saved tables/)
    })

    test('says Save updates Live when Publish instantly is on', () => {
        expect(queryLabSaveUpdatesLive(null)).toBe(false)
        expect(queryLabSaveUpdatesLive({ mode: 'draft', draft: { hash: 'draft-1' } })).toBe(false)
        expect(
            queryLabSaveUpdatesLive({
                enabled: true,
                mode: 'live',
                reason: 'publish-instantly',
                publishInstantly: true
            })
        ).toBe(true)
        expect(
            queryLabSaveUpdatesLive({
                enabled: true,
                mode: 'live',
                reason: 'publish-instantly',
                publishInstantly: true,
                draft: { hash: 'leftover' }
            })
        ).toBe(false)
        expect(QUERY_LAB_APPLIED_SAVE_LIVE).toBe('Save the harness. Save updates Live.')
        expect(queryLabAppliedSavePublish({ saveUpdatesLive: true })).toBe(QUERY_LAB_APPLIED_SAVE_LIVE)
        expect(queryLabAppliedSavePublish({ postgresSource: true, saveUpdatesLive: true })).toBe(
            `${QUERY_LAB_APPLIED_SAVE_LIVE} ${QUERY_LAB_APPLIED_DASHFLOWS}`
        )
        expect(queryLabAppliedSavePublish({ saveUpdatesLive: true })).not.toMatch(/publish from the header/)
        expect(queryLabOrderedPath()).toBe(QUERY_LAB_ORDERED_PATH)
        expect(queryLabOrderedPath({ saveUpdatesLive: true })).toBe(QUERY_LAB_ORDERED_PATH_LIVE_SAVE)
        expect(QUERY_LAB_ORDERED_PATH_LIVE_SAVE).toMatch(/Save updates Live/)
        expect(QUERY_LAB_ORDERED_PATH_LIVE_SAVE).not.toMatch(/then publish/)
    })

    test('qualifies the post-save step for PostgreSQL and drops Dashflows for other sources', () => {
        expect(QUERY_LAB_PUBLISH_HINT).toBe('Next: Publish from the header so Live uses the saved tables.')
        expect(queryLabPublishHint()).toBe(`${QUERY_LAB_PUBLISH_HINT} Test chat runs the saved draft.`)
        expect(queryLabPublishHint({ postgresSource: true })).toBe(
            `${QUERY_LAB_PUBLISH_HINT} ${QUERY_LAB_APPLIED_DASHFLOWS} Test chat runs the saved draft.`
        )
        expect(queryLabPublishHint()).not.toMatch(/Dashflow/)
        expect(queryLabPublishHint({ postgresSource: true })).not.toMatch(/Dashflow sources/)
        expect(queryLabPublishHint({ saveUpdatesLive: true })).toBe('Saved. Live is up to date.')
        expect(queryLabPublishHint({ postgresSource: true, saveUpdatesLive: true })).toBe(
            `Saved. Live is up to date. ${QUERY_LAB_APPLIED_DASHFLOWS}`
        )
        expect(queryLabPublishHint({ saveUpdatesLive: true })).not.toMatch(/Publish from the header/)
    })
})

it('explains the saved-table badge using the current review and apply actions', () => {
    expect(QUERY_LAB_INHERITED_EXPLAIN).toBe(
        '“Using saved tables” means this specialist already uses the saved table list on its connected database node. Checking tables here does not change that list until you choose Review changes and then Apply changes.'
    )
})
