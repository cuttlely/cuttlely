import { useEffect, useRef, useState } from 'react'
import isEqual from 'lodash/isEqual'
import { createDraft, saveExisting } from './draftSave'
import { chooseSource } from './studio'

export const endpoint = (record) => '/dashflows/' + encodeURIComponent(record.id)
const pause = () => new Promise((resolve) => setTimeout(resolve, 1200))
export const explain = (e) => e.response?.data?.message || e.message || 'Check the connection and try again.'
// Keep edits made during a save or refresh in a separate generation. Never retry
// an ambiguous create, overwrite another author's bindings or publish optimistically.
export default function useStudioDraft({ client, initial, definition, sources, user, dashboards, published }) {
    const [record, setRecord] = useState(initial)
    const [draft, setDraft] = useState(
        () =>
            initial?.definition || {
                ...definition,
                harness: definition.harness || chooseSource(sources),
                visibility: 'personal',
                layout: 'canvas'
            }
    )
    const [phase, setPhase] = useState('')
    const [problem, setProblem] = useState('')
    const [saved, setSaved] = useState(draft)
    const [retry, setRetry] = useState(0)
    const [history, setHistory] = useState({ past: [], future: [] })
    const failed = useRef(null)
    const lock = useRef(null)
    const alive = useRef(true)
    const latestDraft = useRef(draft)
    latestDraft.current = draft
    const dirty = draft !== saved
    const ready = !!record?.snapshot && !dirty && !phase && !record.refreshing && !record.error && !problem
    useEffect(() => {
        alive.current = true
        return () => {
            alive.current = false
            lock.current?.abort()
        }
    }, [])
    useEffect(() => {
        if (!dirty || published) return
        const warn = (e) => {
            e.preventDefault()
            e.returnValue = ''
        }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [dirty, published])
    function change(next) {
        const previous = latestDraft.current
        const value = { ...next, layout: 'canvas' }
        latestDraft.current = value
        setHistory((h) => ({ past: [...h.past.slice(-29), previous], future: [] }))
        setDraft(value)
    }
    function move(undo) {
        const { past, future } = history
        if (undo ? !past.length : !future.length) return
        setDraft(undo ? past.at(-1) : future[0])
        setHistory(undo ? { past: past.slice(0, -1), future: [draft, ...future] } : { past: [...past, draft], future: future.slice(1) })
    }
    async function flush(refresh = false) {
        if (published || lock.current) return
        const controller = new AbortController()
        const signal = controller.signal
        lock.current = controller
        const options = { signal, timeout: 30000 }
        let current = record
        try {
            setProblem('')
            if (dirty && !current?.refreshing) {
                setPhase('Saving draft…')
                const response = current
                    ? await saveExisting(client, endpoint(current), current, draft, signal)
                    : await createDraft(client, draft, dashboards, user, signal)
                if (signal.aborted) return
                if (response.conflict)
                    throw Error(
                        'Someone changed this dashboard. Your edits are still here. Open the latest draft in another tab before continuing.'
                    )
                current = response.waiting || response.data
                if (!response.waiting) {
                    setSaved(draft)
                    if (!record) window.history.replaceState(window.history.state, '', endpoint(current))
                }
                setRecord(current)
            }
            if (!current) return
            const url = endpoint(current)
            if (!current.refreshing && current.definition.cards.length && (refresh || !current.snapshot)) {
                setPhase('Loading checked data…')
                await client.post(url + '/refresh', { preferCache: !refresh }, options)
            } else if (!current.refreshing) return
            for (let i = 0; i < 600 && !signal.aborted; i++) {
                setPhase('Refreshing · ' + Math.floor(i * 1.2) + 's')
                await pause()
                if (signal.aborted) return
                const status = await client.get(url + '/refresh-status', options)
                if (status.data.refreshing) continue
                const { data } = await client.get(url, options)
                if (signal.aborted) return
                if (data.revision !== current.revision) throw Error('A newer revision is available. Reload before continuing.')
                if (data.refreshing) continue
                setRecord(data)
                if (data.error || !data.snapshot)
                    throw Error('Draft saved. The data could not refresh. Retry or check the source in Advanced.')
                return
            }
            throw Error('The refresh is still running. Check again in a moment.')
        } catch (e) {
            if (!signal.aborted) {
                failed.current = draft
                setProblem(explain(e))
            }
        } finally {
            lock.current = null
            if (alive.current) setPhase('')
        }
    }
    useEffect(() => {
        if (problem && draft !== failed.current) setProblem('')
    }, [draft, problem])
    useEffect(() => {
        if (published || phase || problem || !draft.harness || !draft.title.trim() || (!dirty && !record?.refreshing)) return
        const timer = setTimeout(() => flush(), 500)
        return () => clearTimeout(timer)
        // flush reads exactly the version queued here. A phase change rechecks pending edits.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft, dirty, phase, problem, retry, published, record])
    function adoptPublished(data, audience) {
        const hasDef = Boolean(data?.definition)
        const nextCsv = data?.definition?.allowPublicCsvExport === true
        const syncCsv = (def) => {
            if (!def) return def
            const copy = { ...def }
            if (nextCsv) copy.allowPublicCsvExport = true
            else delete copy.allowPublicCsvExport
            return copy
        }
        const nextDraft = hasDef ? syncCsv(draft) : draft
        const nextRevision = data?.revision ?? record?.revision
        setRecord((prev) => ({
            ...prev,
            published: true,
            publicMode: data?.publicMode,
            publicToken: data?.publicToken,
            passwordProtected: Boolean(data?.passwordProtected),
            publicationAudience: audience,
            publicationInteractive: data?.definition?.interactive || null,
            ...(hasDef ? { definition: syncCsv(prev?.definition || draft) } : {}),
            ...(nextRevision !== undefined ? { revision: nextRevision } : {})
        }))
        if (hasDef) {
            setDraft(nextDraft)
            setSaved(nextDraft)
            // Undo/redo history must not bring back an older public CSV export setting.
            setHistory((h) => ({ past: h.past.map(syncCsv), future: h.future.map(syncCsv) }))
        }
    }
    function adoptSaved(data) {
        // A server default save may finish after another local edit. Preserve
        // those edits while adopting the acknowledged parameters and revision.
        const current = latestDraft.current
        const mergeEdits = (server, before, after) => {
            const next = { ...server }
            for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
                if (isEqual(before?.[key], after?.[key])) continue
                if (Object.hasOwn(after || {}, key)) next[key] = after[key]
                else delete next[key]
            }
            return next
        }
        let next = data.definition
        if (current !== draft) {
            next = mergeEdits(next, draft, current)
            next.cards = current.cards.map((card) => {
                const before = draft.cards.find((c) => c.id === card.id)
                const server = data.definition.cards.find((c) => c.id === card.id)
                if (!before || !server) return card
                return { ...mergeEdits(server, before, card), params: mergeEdits(server.params, before.params, card.params) }
            })
        }
        setRecord(data)
        setDraft(next)
        setSaved(data.definition)
        if (current === draft) setHistory({ past: [], future: [] })
        setProblem('')
    }
    return {
        adoptSaved,
        record,
        setRecord,
        adoptPublished,
        draft,
        change,
        history,
        move,
        phase,
        problem,
        dirty,
        ready,
        refresh: () => flush(true),
        retry: () => {
            setProblem('')
            if (!dirty) void flush(true)
            else setRetry((n) => n + 1)
        }
    }
}
