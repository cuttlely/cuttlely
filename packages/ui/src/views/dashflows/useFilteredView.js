import { useEffect, useRef, useState } from 'react'
import isEqual from 'lodash/isEqual'
import {
    activeCardIds,
    dependentChoices,
    hasOverride,
    selectedValue,
    requiresApply,
    selectionLabels,
    selectionProblem,
    setFilterValue
} from './filterSelections'

const empty = (descriptors) => ({
    descriptors,
    selections: {},
    cardOverrides: {},
    appliedSelections: {},
    appliedCardOverrides: {},
    cleared: {},
    cards: {},
    pending: [],
    pendingLabels: {},
    failed: {},
    problems: [],
    appliedGeneration: 0,
    resetKey: 0,
    terminal: ''
})
const noDescriptors = []
export default function useFilteredView({
    client,
    id,
    publicationId,
    snapshot,
    revision,
    descriptors = noDescriptors,
    draft = false,
    enabled = true
}) {
    const [state, render] = useState(() => empty(descriptors))
    const current = useRef(state)
    const counter = useRef(0)
    const request = useRef(null)
    const timer = useRef(null)
    const lastRefresh = useRef(false)
    const identity = JSON.stringify([id, publicationId, snapshot, revision, draft, enabled])
    const opened = useRef(identity)
    const update = (next) => {
        current.current = next
        render(next)
    }
    const cancel = () => {
        clearTimeout(timer.current)
        request.current?.abort()
        request.current = null
    }
    useEffect(() => {
        opened.current = identity
        counter.current++
        cancel()
        update(empty(descriptors))
        return cancel
        // Selection state belongs to this opened publication or saved draft only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [identity, descriptors])
    const valid = (value) =>
        descriptors.every((d) => {
            const active = d.scope === 'card' ? hasOverride(d, value) : Object.hasOwn(value.selections, d.id)
            return !active || !selectionProblem(d, selectedValue(d, value), dependentChoices(d, descriptors, value))
        })
    async function execute(refresh = false, commit = true) {
        cancel()
        let value = current.current
        if (!enabled || !id || !snapshot || value.terminal) return
        if (commit) {
            value = {
                ...value,
                appliedSelections: { ...value.selections },
                appliedCardOverrides: Object.fromEntries(
                    Object.entries(value.cardOverrides || {}).map(([cardId, entries]) => [cardId, { ...entries }])
                )
            }
            update(value)
        }
        const requestValue = {
            ...value,
            selections: value.appliedSelections || {},
            cardOverrides: value.appliedCardOverrides || {}
        }
        if (!valid(requestValue)) return
        lastRefresh.current = refresh
        const active = activeCardIds(descriptors, requestValue)
        const cards = refresh ? [...new Set(descriptors.flatMap((d) => d.affectedCardIds))] : active
        if (!cards.length) {
            update({ ...value, cards: {}, pending: [], failed: {}, pendingLabels: {}, appliedGeneration: counter.current })
            return
        }
        const generation = counter.current || ++counter.current
        const token = opened.current
        const controller = new AbortController()
        request.current = controller
        const pending = [...new Set([...cards, ...Object.keys(value.cards)])]
        const pendingLabels = Object.fromEntries(pending.map((cardId) => [cardId, selectionLabels(cardId, descriptors, requestValue)]))
        // Results for cards returned to their defaults disappear together with the next response.
        update({ ...value, pending, pendingLabels, failed: {}, problems: [] })
        try {
            const { data } = await client.post(
                '/dashflows/' + encodeURIComponent(id) + (draft ? '/draft-view' : '/view'),
                {
                    ...(draft ? { revision } : { publication: publicationId }),
                    snapshot,
                    generation,
                    selections: requestValue.selections,
                    cardOverrides: requestValue.cardOverrides,
                    cards,
                    refresh
                },
                { signal: controller.signal }
            )
            if (
                controller.signal.aborted ||
                generation !== counter.current ||
                token !== opened.current ||
                data.generation !== generation ||
                (draft ? data.revision !== revision : data.publication !== publicationId)
            )
                return
            const nextCards = {},
                failed = {}
            for (const row of data.cards) {
                if (row.status === 'failed') {
                    if (value.cards[row.cardId]) nextCards[row.cardId] = value.cards[row.cardId]
                    failed[row.cardId] = true
                } else nextCards[row.cardId] = row
            }
            update({ ...current.current, cards: nextCards, failed, pending: [], pendingLabels, error: '', appliedGeneration: generation })
        } catch (e) {
            if (controller.signal.aborted || generation !== counter.current || token !== opened.current) return
            const body = e.response?.data
            const message = body?.message || 'Could not update these cards. Try again.'
            if (e.response?.status === 409) {
                update({ ...current.current, pending: [], terminal: message })
            } else {
                update({
                    ...current.current,
                    pending: [],
                    failed: Object.fromEntries(pending.map((id) => [id, true])),
                    problems: body?.problems || [],
                    error: message
                })
            }
        } finally {
            if (request.current === controller) request.current = null
        }
    }
    function change(d, value, follow = false) {
        if (current.current.terminal) return
        const manual = requiresApply(d, descriptors)
        // A range or dependent edit stays unapplied, so it must not drop a scheduled or in-flight value request.
        if (!manual) {
            counter.current++
            cancel()
        }
        const next = {
            ...current.current,
            ...setFilterValue(descriptors, current.current, d, value, follow),
            problems: [],
            error: ''
        }
        if (manual) {
            // Ranges and dependent filters stay unapplied until Apply, so the prior result stays current.
            update(next)
            return
        }
        next.pending = []
        const requestValue = {
            ...next,
            selections: { ...(next.appliedSelections || {}) },
            cardOverrides: Object.fromEntries(
                Object.entries(next.appliedCardOverrides || {}).map(([cardId, entries]) => [cardId, { ...entries }])
            )
        }
        const edited = setFilterValue(descriptors, requestValue, d, value, follow)
        requestValue.selections = edited.selections
        requestValue.cardOverrides = edited.cardOverrides
        if (!valid(requestValue)) {
            update(next)
            return
        }
        const cards = [...new Set([...activeCardIds(descriptors, requestValue), ...Object.keys(next.cards)])]
        next.pending = cards
        next.pendingLabels = Object.fromEntries(cards.map((id) => [id, selectionLabels(id, descriptors, requestValue)]))
        next.appliedSelections = { ...requestValue.selections }
        next.appliedCardOverrides = requestValue.cardOverrides
        update(next)
        timer.current = setTimeout(() => void execute(false, false), 400)
    }
    function reset() {
        counter.current++
        cancel()
        update({ ...empty(descriptors), resetKey: current.current.resetKey + 1 })
    }
    function discard() {
        const value = current.current
        update({
            ...value,
            selections: { ...value.appliedSelections },
            cardOverrides: Object.fromEntries(
                Object.entries(value.appliedCardOverrides).map(([cardId, entries]) => [cardId, { ...entries }])
            ),
            cleared: {},
            problems: []
        })
    }
    return {
        state,
        change,
        reset,
        discard,
        hasUnapplied: !isEqual(state.selections, state.appliedSelections) || !isEqual(state.cardOverrides, state.appliedCardOverrides),
        apply: () => {
            counter.current++
            void execute()
        },
        refresh: () => {
            counter.current++
            void execute(true, false)
        },
        retry: () => {
            counter.current++
            void execute(lastRefresh.current, false)
        },
        valid: valid(state),
        disabled: !enabled || !!state.terminal
    }
}
