import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { endpoint, explain } from './useStudioDraft'
import { displayRows } from './studio'

function commonFields(record) {
    const cards = record.definition.cards
    const snapshot = record.snapshot
    if (
        !snapshot ||
        snapshot.pipelineViews ||
        !cards.length ||
        cards.some((c) => c.aggregateSql || c.rowsPath || c.lookup || c.selectionCountPath || c.completePath || c.comparison)
    )
        return []
    const items = snapshot.cards
    if (items.some((c) => c.evidenceRows)) return []
    const rows = items.flatMap((c) => c.rows)
    return Object.keys(rows[0] || {}).filter(
        (k) => /^[a-z][a-z0-9_]{0,79}$/i.test(k) && rows.every((row) => typeof row[k] === 'string' && row[k].trim())
    )
}
export default function StudioShare({ client, record, setRecord, adoptPublished, canShare, ready, onClose }) {
    const fixed = record.definition.audience
    const previous = fixed || record.publicationAudience
    const [mode, setMode] = useState(previous ? 'selected' : record.publicToken && canShare ? 'public' : 'team')
    const [field, setField] = useState(previous?.field || '')
    const [members, setMembers] = useState([])
    const [people, setPeople] = useState(previous?.readers || [])
    const [preview, setPreview] = useState('')
    const [password, setPassword] = useState('')
    const [removePassword, setRemovePassword] = useState(false)
    const [allowPublicCsvExport, setAllowPublicCsvExport] = useState(Boolean(record.definition?.allowPublicCsvExport))
    const [error, fail] = useState('')
    const [working, setWorking] = useState(false)
    const [notice, setNotice] = useState('')
    const selected = mode === 'selected'
    const link = record.publicToken ? '/public/dashboards/' + record.publicToken : '/dashboards/' + record.id
    const fields = commonFields(record)
    const options = [...new Set(record.snapshot?.cards.flatMap((c) => c.rows.map((row) => row[field])).filter(Boolean))].sort()
    const active = people.find((r) => r.userId === preview) || people[0]
    const willBePasswordProtected = mode === 'public' && !removePassword && (password.length > 0 || Boolean(record.passwordProtected))
    const passwordInvalid =
        mode === 'public' &&
        !removePassword &&
        password.length > 0 &&
        (password.trim().length === 0 || password.length < 6 || password.length > 128)
    const needColumns =
        ((mode === 'public' && !willBePasswordProtected) || (selected && field)) &&
        record.definition.cards.some((c) => c.kind === 'table' && !c.columns?.length)
    useEffect(() => {
        if (!selected) return
        const abort = new AbortController()
        client
            .get('/dashflows/readers', { signal: abort.signal })
            .then(({ data }) => setMembers(data))
            .catch(() => {
                if (!abort.signal.aborted) fail('Could not load workspace members. Reopen sharing to try again.')
            })
        return () => abort.abort()
    }, [client, selected])
    async function publish(revoke) {
        setWorking(true)
        fail('')
        setNotice('')
        try {
            const url = endpoint(record) + '/publish'
            if (revoke) {
                await client.delete(url)
                setRecord({ ...record, published: false, publicToken: null, passwordProtected: false, publicationAudience: null })
                setPassword('')
                setRemovePassword(false)
                setNotice('Publication revoked. Your draft is still saved.')
            } else {
                if (passwordInvalid) {
                    fail('Dashboard password must be 6 to 128 characters and cannot be blank.')
                    return
                }
                const audience =
                    !fixed && selected
                        ? {
                              ...(field ? { field } : {}),
                              readers: people.map(({ userId, values }) => (field ? { userId, values } : { userId }))
                          }
                        : undefined
                const payload = {
                    revision: record.revision,
                    public: mode === 'public',
                    audience,
                    replaceAudience: true
                }
                if (mode === 'public') {
                    payload.allowPublicCsvExport = allowPublicCsvExport
                    if (removePassword) payload.password = null
                    else if (password.length > 0) payload.password = password
                }
                const { data } = await client.post(url, payload)
                if (adoptPublished) {
                    adoptPublished(data, fixed || audience)
                } else {
                    setRecord({
                        ...record,
                        published: true,
                        publicMode: data.publicMode,
                        publicToken: data.publicToken,
                        passwordProtected: Boolean(data.passwordProtected),
                        publicationAudience: fixed || audience,
                        ...(data.definition ? { definition: data.definition } : {}),
                        ...(data.revision !== undefined ? { revision: data.revision } : {})
                    })
                }
                setPassword('')
                setRemovePassword(false)
                setNotice('Published this snapshot. Future draft edits stay separate.')
            }
        } catch (e) {
            fail(explain(e))
        } finally {
            setWorking(false)
        }
    }
    return (
        <section className='vs-panel' aria-label='Publish dashboard'>
            <header>
                Publish snapshot
                <button onClick={onClose} aria-label='Close sharing'>
                    ×
                </button>
            </header>
            <p>Choose who can view this saved version. A new publication replaces the previous audience.</p>
            {record.publicToken && record.publicMode !== 'display' && (
                <p role='alert'>This older public link includes source evidence and actions until you revoke or republish it.</p>
            )}
            <fieldset disabled={working || !!fixed}>
                <label>
                    Audience
                    <select
                        value={mode}
                        onChange={(e) => {
                            setMode(e.target.value)
                            fail('')
                            setNotice('')
                        }}
                    >
                        <option value='team'>Workspace viewers</option>
                        <option value='selected'>Selected people</option>
                        {canShare && <option value='public'>Anyone with the link</option>}
                    </select>
                </label>
                {mode === 'public' && (
                    <>
                        <p>
                            {willBePasswordProtected
                                ? 'Password-protected public links unlock the full snapshot after visitors enter the password.'
                                : 'Anonymous public links show chart values, notes, images and the first 10 displayed table rows. Hidden fields, evidence and live actions stay off.'}{' '}
                            Signed-in workspace viewers can still open the team version.
                        </p>
                        {record.passwordProtected && !removePassword && <p role='status'>Password protected</p>}
                        <label>
                            Require password to view
                            <input
                                type='password'
                                autoComplete='new-password'
                                value={password}
                                disabled={removePassword}
                                placeholder={
                                    record.passwordProtected ? 'Leave blank to keep current password' : 'Optional (min 6 characters)'
                                }
                                onChange={(e) => {
                                    setPassword(e.target.value)
                                    fail('')
                                }}
                            />
                        </label>
                        {passwordInvalid && <p role='alert'>Password must be 6 to 128 characters and cannot be blank.</p>}
                        {record.passwordProtected && (
                            <label>
                                <input
                                    type='checkbox'
                                    checked={removePassword}
                                    onChange={(e) => {
                                        setRemovePassword(e.target.checked)
                                        if (e.target.checked) setPassword('')
                                        fail('')
                                    }}
                                />
                                Remove password protection
                            </label>
                        )}
                        <label>
                            <input
                                type='checkbox'
                                checked={allowPublicCsvExport}
                                onChange={(e) => {
                                    setAllowPublicCsvExport(e.target.checked)
                                    fail('')
                                }}
                            />
                            Allow CSV export on this public link
                        </label>
                    </>
                )}
                {mode === 'team' && <p>Everyone with dashboard viewing access in this workspace can inspect the frozen data.</p>}
                {selected && (
                    <>
                        <label>
                            Limit rows by
                            <select
                                value={field}
                                onChange={(e) => {
                                    setField(e.target.value)
                                    setPeople(people.map(({ userId }) => ({ userId, values: [] })))
                                }}
                            >
                                <option value=''>All rows</option>
                                {fields.map((k) => (
                                    <option key={k}>{k}</option>
                                ))}
                            </select>
                        </label>
                        {!fields.length && (
                            <p>
                                Row limits require one shared text field on every flat result. Aggregated or joined results cannot be split
                                safely.
                            </p>
                        )}
                        {members.map((m) => {
                            const person = people.find((r) => r.userId === m.id)
                            return (
                                <div key={m.id}>
                                    <label>
                                        <input
                                            type='checkbox'
                                            checked={!!person}
                                            onChange={() =>
                                                setPeople(
                                                    person ? people.filter((p) => p !== person) : [...people, { userId: m.id, values: [] }]
                                                )
                                            }
                                        />
                                        {m.name || 'Workspace member'}
                                    </label>
                                    {person && field && (
                                        <div className='vs-values'>
                                            {options.map((v) => (
                                                <label key={v}>
                                                    <input
                                                        type='checkbox'
                                                        checked={person.values?.includes(v) || false}
                                                        onChange={(e) =>
                                                            setPeople(
                                                                people.map((p) =>
                                                                    p === person
                                                                        ? {
                                                                              ...p,
                                                                              values: e.target.checked
                                                                                  ? [...(p.values || []), v]
                                                                                  : p.values.filter((x) => x !== v)
                                                                          }
                                                                        : p
                                                                )
                                                            )
                                                        }
                                                    />
                                                    {v}
                                                </label>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </>
                )}
            </fieldset>
            {selected && active && (
                <>
                    <label>
                        Preview as
                        <select value={active.userId} onChange={(e) => setPreview(e.target.value)}>
                            {people.map((r) => (
                                <option key={r.userId} value={r.userId}>
                                    {members.find((m) => m.id === r.userId)?.name || 'Member unavailable'}
                                </option>
                            ))}
                        </select>
                    </label>
                    {record.definition.cards.map((c) => (
                        <p key={c.id}>
                            {c.title} ·{' '}
                            {
                                displayRows(
                                    c,
                                    record.snapshot?.cards.find((s) => s.cardId === c.id),
                                    { field, values: active.values || [] }
                                ).length
                            }{' '}
                            visible rows
                        </p>
                    ))}
                </>
            )}
            {needColumns && <p>Choose visible table columns in the card’s Data tab first.</p>}
            {!ready && <p>Finish saving and refreshing before publishing.</p>}
            {error && <p role='alert'>{error}</p>}
            <button
                className='vs-primary'
                disabled={
                    working ||
                    !ready ||
                    needColumns ||
                    passwordInvalid ||
                    (selected &&
                        (!people.length || people.some((r) => !members.some((m) => m.id === r.userId) || (field && !r.values?.length))))
                }
                onClick={() => publish(false)}
            >
                {working ? 'Working…' : 'Publish snapshot'}
            </button>
            {notice && <p role='status'>{notice}</p>}
            {record.published && (
                <>
                    <label>
                        Current {record.publicToken ? 'public' : 'workspace'} link
                        <input readOnly value={window.location.origin + link} onFocus={(e) => e.target.select()} />
                    </label>
                    <button disabled={working} onClick={() => publish(true)}>
                        Revoke publication
                    </button>
                </>
            )}
        </section>
    )
}
StudioShare.propTypes = {
    client: PropTypes.func.isRequired,
    record: PropTypes.object.isRequired,
    setRecord: PropTypes.func,
    adoptPublished: PropTypes.func,
    canShare: PropTypes.bool,
    ready: PropTypes.bool,
    onClose: PropTypes.func
}
