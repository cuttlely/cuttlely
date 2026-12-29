import { queryLabNextStep } from './nextStep'
import { QUERY_LAB_NO_SPECIALIST, queryLabAppliedSavePublish } from './copy'
import { ONE_CONNECTION_NOTICE } from './model'

test('resolves steps in priority order', () => {
    const ready = {
        specialists: [{ nodeId: 'sp_1' }],
        postgresNodes: [{ nodeId: 'pg_1', credentialId: 'cred_1' }],
        activeSpecialist: { nodeId: 'sp_1', status: 'inherited' },
        activePostgresNode: { nodeId: 'pg_1', credentialId: 'cred_1' },
        hasPendingSelectionEdits: true,
        hasVerifiedPreview: true,
        appliedNeedsSave: true,
        isDirty: true,
        hasDraft: true,
        saveUpdatesLive: false
    }
    const cases = [
        [{ specialists: [], postgresNodes: [] }, 'add-specialist', 'Add a specialist', QUERY_LAB_NO_SPECIALIST],
        [
            { postgresNodes: [] },
            'add-database',
            'Add a database on Canvas',
            'Add a database node on Canvas and connect it to a specialist.'
        ],
        [
            { activeSpecialist: { status: 'missing-connection' } },
            'wire-database',
            'Connect a database on Canvas',
            'This specialist has no database yet.'
        ],
        [{ activeSpecialist: { status: 'multiple-connections' } }, 'fix-connections', 'Fix connections on Canvas', ONE_CONNECTION_NOTICE],
        [
            { activePostgresNode: { nodeId: 'pg_1' } },
            'connect-credential',
            'Connect database credential',
            'Choose a saved read-only credential for this database.'
        ],
        [{ hasVerifiedPreview: false }, 'review', 'Review changes', 'Review what will change before applying.'],
        [{}, 'apply', 'Apply changes', 'Apply the reviewed changes to the agent team.'],
        [{ hasPendingSelectionEdits: false }, 'save', 'Save', queryLabAppliedSavePublish({ postgresSource: true })],
        [
            { hasPendingSelectionEdits: false, saveUpdatesLive: true },
            'save',
            'Save',
            queryLabAppliedSavePublish({ postgresSource: true, saveUpdatesLive: true })
        ],
        [
            { hasPendingSelectionEdits: false, activePostgresNode: { credentialId: 'cred_1', requiresManagedScope: true } },
            'save',
            'Save',
            queryLabAppliedSavePublish()
        ],
        [{ hasPendingSelectionEdits: false, appliedNeedsSave: false }, 'save', 'Save', 'Save to keep your canvas changes.'],
        [
            { hasPendingSelectionEdits: false, appliedNeedsSave: false, isDirty: false },
            'publish',
            null,
            'Saved as a draft. Publish from the top bar to update Live.'
        ],
        [
            { hasPendingSelectionEdits: false, appliedNeedsSave: false, isDirty: false, saveUpdatesLive: true },
            'choose-tables',
            null,
            'Tick the tables this specialist may read.'
        ],
        [
            { hasPendingSelectionEdits: false, appliedNeedsSave: false, isDirty: false, hasDraft: false },
            'choose-tables',
            null,
            'Tick the tables this specialist may read.'
        ]
    ]
    for (const [overrides, key, label, hint] of cases) {
        expect(queryLabNextStep({ ...ready, ...overrides })).toEqual({ key, label, hint })
    }
})
