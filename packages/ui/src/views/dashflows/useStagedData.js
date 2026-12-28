import { useEffect, useRef, useState } from 'react'
import isEqual from 'lodash/isEqual'
import { applyStagedCard } from './paramControls'
export function dataDifference(card, next) {
    const patch = {}
    for (const key of new Set([...Object.keys(card), ...Object.keys(next)])) if (!isEqual(card[key], next[key])) patch[key] = next[key]
    return patch
}
export default function useStagedData({ client, harness, cards, commit }) {
    const [stagedData, setStagedData] = useState(() => new Map())
    const [resets, setResets] = useState(() => new Map())
    const [checks, setChecks] = useState(() => new Map())
    const [issues, setIssues] = useState(() => new Map())
    const [attempt, setAttempt] = useState(0)
    const sequences = useRef(new Map())
    const bases = useRef(new Map())
    const current = useRef({ cards, commit })
    current.current = { cards, commit }
    const invalidate = (id) => sequences.current.set(id, (sequences.current.get(id) || 0) + 1)
    function rebasedPatch(card, patch) {
        const base = bases.current.get(card.id)
        const next = { ...patch }
        // A later Appearance edit takes precedence over a pending source reset.
        for (const key of ['formats', 'unitHint']) if (base && !isEqual(base[key], card[key])) delete next[key]
        return next
    }
    function discard(id, keepCheck = false, remount = false) {
        // A successful commit clears the staged patch but must not rebuild the Advanced section under the cursor.
        if (remount) setResets((prev) => new Map(prev).set(id, (prev.get(id) || 0) + 1))
        invalidate(id)
        bases.current.delete(id)
        setStagedData((prev) => {
            const next = new Map(prev)
            next.delete(id)
            return next
        })
        setIssues((prev) => {
            const next = new Map(prev)
            next.delete(id)
            return next
        })
        if (!keepCheck)
            setChecks((prev) => {
                const next = new Map(prev)
                next.delete(id)
                return next
            })
    }
    function stage(id, patch) {
        invalidate(id)
        setStagedData((prev) => {
            const next = new Map(prev)
            const card = current.current.cards.find((c) => c.id === id)
            if (!card) return prev
            if (!bases.current.has(id)) bases.current.set(id, card)
            const diff = dataDifference(card, applyStagedCard(card, rebasedPatch(card, { ...prev.get(id), ...patch })))
            if (Object.keys(diff).length) next.set(id, diff)
            else next.delete(id)
            return next
        })
    }
    function invalid(id, message) {
        invalidate(id)
        setIssues((prev) => new Map(prev).set(id, message))
        if (message) setStagedData((prev) => (prev.has(id) ? prev : new Map(prev).set(id, {})))
    }
    useEffect(() => {
        const timers = []
        let alive = true
        for (const [id, patch] of stagedData) {
            const card = cards.find((c) => c.id === id)
            if (!card) {
                discard(id)
                continue
            }
            invalidate(id)
            const sequence = sequences.current.get(id)
            if (issues.get(id)) continue
            const diff = dataDifference(card, applyStagedCard(card, rebasedPatch(card, patch)))
            if (!Object.keys(diff).length) {
                discard(id)
                continue
            }
            setChecks((prev) =>
                new Map(prev).set(id, { pending: true, problems: [], warnings: [], outputColumns: prev.get(id)?.outputColumns })
            )
            timers.push(
                setTimeout(async () => {
                    try {
                        const { data } = await client.post('/dashflows/validate-card', { harness, card: applyStagedCard(card, diff) })
                        if (!alive || sequences.current.get(id) !== sequence) return
                        setChecks((prev) => new Map(prev).set(id, data))
                        if (!data.problems?.length) {
                            const latest = current.current.cards.find((c) => c.id === id)
                            if (latest) current.current.commit(latest, diff)
                            discard(id, true)
                        }
                    } catch (e) {
                        if (!alive || sequences.current.get(id) !== sequence) return
                        const shape = e.response?.status >= 400 && e.response.status < 500
                        setChecks((prev) =>
                            new Map(prev).set(
                                id,
                                shape
                                    ? {
                                          problems: e.response.data.problems || [
                                              { field: '', message: e.response.data.message || 'Check this card.' }
                                          ]
                                      }
                                    : { failed: true, problems: [] }
                            )
                        )
                    }
                }, 400)
            )
        }
        return () => {
            alive = false
            timers.forEach(clearTimeout)
        }
        // Each response is bound to this card generation, including draft history changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stagedData, cards, harness, client, issues, attempt])
    return {
        stagedData,
        resets,
        checks,
        issues,
        stage,
        invalid,
        discard,
        retry: () => setAttempt((n) => n + 1),
        card: (card) => applyStagedCard(card, rebasedPatch(card, stagedData.get(card.id)))
    }
}
