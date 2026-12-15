import Clarification, { useClarification } from './Clarification'
import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { IconSparkles } from '@tabler/icons-react'
import { keysFor, modelsForKeys, modelForKeys, onlyFit } from '@/utils/yourKey'

export default function FileDesignAI({ initial, client, harnesses, columns, onApply, run, busy }) {
    const [available, setAvailable] = useState(null)
    const [assist, setAssist] = useState(!!initial)
    const [model, setModel] = useState({})
    const [configured, setConfigured] = useState(null)
    useEffect(() => {
        if (!assist) return
        let active = true
        client
            .get('/dashflows/designer-mode')
            .then(({ data }) => {
                if (active) setConfigured(!!data?.configured)
            })
            .catch(() => {
                if (active) setConfigured(false)
            })
        return () => {
            active = false
        }
    }, [assist, client])
    const [selected, setSelected] = useState(harnesses[0]?.name || '')
    const [question, setQuestion] = useState(initial || '')
    useEffect(() => {
        let active = true
        if (configured !== false || !assist || selected || available) return
        Promise.all([client.get('/assistants/components/chatmodels'), client.get('/credentials')])
            .then(([components, credentials]) => {
                if (!active) return
                const keys = credentials.data.map(({ id, name, credentialName }) => ({ id, name, credentialName }))
                const models = modelsForKeys(components.data, keys)
                const first = modelForKeys(models, keys)
                if (first) setModel({ nodeName: first.component.name, modelName: first.modelName || '', credential: first.credential })
                setAvailable({ keys, models })
            })
            .catch(() => {
                if (active) setAvailable({ keys: [], models: [] })
            })
        return () => {
            active = false
        }
    }, [assist, selected, client, available, configured])
    const keys = available
        ? keysFor(
              available.models.find((c) => c.name === model.nodeName),
              available.keys
          )
        : []
    const reply = useClarification(question)
    const design = () =>
        run('Designing from your headings', async () => {
            const { data } = await client.post('/dashflows/uploads/design', {
                question: reply.request,
                columns,
                ...(configured ? {} : selected ? { harness: selected } : { model })
            })
            if (data.clarification) return reply.ask(data.clarification)
            reply.clear()
            onApply(data)
            setAssist(false)
        })
    const ready = Boolean(
        configured || (configured === false && (selected || (model.nodeName && model.credential && model.modelName?.trim())))
    )
    return (
        <div className='df-file-assist'>
            <button type='button' aria-expanded={assist} disabled={busy} onClick={() => setAssist(!assist)}>
                <IconSparkles size={17} />
                Design with AI <small>Describe your dashboard</small>
            </button>
            {assist && (
                <>
                    <div className='df-file-fields'>
                        {configured === true && <span>Using the workspace Grasp designer</span>}
                        {configured === null && <span>Checking workspace designer…</span>}
                        {configured === false && harnesses.length > 0 && (
                            <label>
                                Design with
                                <select
                                    disabled={busy}
                                    value={selected}
                                    onChange={(e) => {
                                        reply.clear()
                                        setSelected(e.target.value)
                                    }}
                                >
                                    {harnesses.map((h) => (
                                        <option key={h.name}>{h.name}</option>
                                    ))}
                                    <option value=''>Choose a chat model</option>
                                </select>
                            </label>
                        )}
                        {configured === false &&
                            !selected &&
                            (!available ? (
                                <span>Checking workspace models…</span>
                            ) : !available.models.length ? (
                                <p>
                                    No compatible model or credential is available. Ask your workspace admin to connect one, or use the
                                    chart controls below.
                                </p>
                            ) : (
                                <>
                                    <label>
                                        Chat provider
                                        <select
                                            disabled={busy}
                                            value={model.nodeName}
                                            onChange={(e) => {
                                                const chosen = available.models.find((c) => c.name === e.target.value)
                                                setModel({
                                                    nodeName: chosen.name,
                                                    credential: onlyFit(keysFor(chosen, available.keys)),
                                                    modelName: modelForKeys([chosen], available.keys)?.modelName || ''
                                                })
                                            }}
                                        >
                                            {available.models.map((c) => (
                                                <option key={c.name} value={c.name}>
                                                    {c.label || c.name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label>
                                        Workspace credential
                                        <select
                                            disabled={busy}
                                            value={model.credential}
                                            onChange={(e) => setModel({ ...model, credential: e.target.value })}
                                        >
                                            <option value=''>Choose a credential</option>
                                            {keys.map((k) => (
                                                <option key={k.id} value={k.id}>
                                                    {k.name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label>
                                        Model name
                                        <input
                                            disabled={busy}
                                            value={model.modelName}
                                            onChange={(e) => setModel({ ...model, modelName: e.target.value })}
                                        />
                                    </label>
                                </>
                            ))}
                    </div>
                    <label>
                        What should this dashboard show?
                        <textarea
                            placeholder='Compare forecast churn by region and show pipeline by stage.'
                            maxLength={2000}
                            disabled={busy}
                            value={question}
                            onChange={(e) => {
                                reply.clear()
                                setQuestion(e.target.value)
                            }}
                        />
                    </label>
                    <small>
                        Only your question and selected column names and types go to the model. Review them for sensitive information.
                    </small>
                    <Clarification reply={reply} busy={!!busy} onContinue={design} onDismiss={reply.clear} />
                    <button type='button' disabled={busy || !ready || !question.trim() || reply.blocked} onClick={design}>
                        Suggest charts
                    </button>
                </>
            )}
        </div>
    )
}
FileDesignAI.propTypes = {
    initial: PropTypes.string,
    client: PropTypes.any,
    harnesses: PropTypes.array,
    columns: PropTypes.array,
    onApply: PropTypes.func,
    run: PropTypes.func,
    busy: PropTypes.bool
}
