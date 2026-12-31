import { QUERY_LAB_NO_SPECIALIST, queryLabAppliedSavePublish } from './copy'
import { ONE_CONNECTION_NOTICE } from './model'

export function queryLabNextStep({
    specialists = [],
    postgresNodes = [],
    activeSpecialist,
    activePostgresNode,
    hasPendingSelectionEdits = false,
    hasVerifiedPreview = false,
    appliedNeedsSave = false,
    isDirty = false,
    hasDraft = false,
    saveUpdatesLive = false
}) {
    if (!specialists.length) return { key: 'add-specialist', label: 'Add a specialist', hint: QUERY_LAB_NO_SPECIALIST }
    if (!postgresNodes.length) {
        return {
            key: 'add-database',
            label: 'Add a database on Canvas',
            hint: 'Add a database node on Canvas and connect it to a specialist.'
        }
    }
    if (activeSpecialist?.status === 'missing-connection') {
        return { key: 'wire-database', label: 'Connect a database on Canvas', hint: 'This specialist has no database yet.' }
    }
    if (activeSpecialist?.status === 'multiple-connections') {
        return { key: 'fix-connections', label: 'Fix connections on Canvas', hint: ONE_CONNECTION_NOTICE }
    }
    if (activePostgresNode && !activePostgresNode.credentialId) {
        return {
            key: 'connect-credential',
            label: 'Connect database credential',
            hint: 'Choose a saved read-only credential for this database.'
        }
    }
    if (hasPendingSelectionEdits) {
        return hasVerifiedPreview
            ? { key: 'apply', label: 'Apply changes', hint: 'Apply the reviewed changes to the agent team.' }
            : { key: 'review', label: 'Review changes', hint: 'Review what will change before applying.' }
    }
    if (appliedNeedsSave || isDirty) {
        return {
            key: 'save',
            label: 'Save',
            hint: appliedNeedsSave
                ? queryLabAppliedSavePublish({
                      postgresSource: Boolean(activePostgresNode && !activePostgresNode.requiresManagedScope),
                      saveUpdatesLive
                  })
                : 'Save to keep your canvas changes.'
        }
    }
    if (hasDraft && !saveUpdatesLive) {
        return { key: 'publish', label: null, hint: 'Saved as a draft. Publish from the top bar to update Live.' }
    }
    return { key: 'choose-tables', label: null, hint: 'Tick the tables this specialist may read.' }
}
