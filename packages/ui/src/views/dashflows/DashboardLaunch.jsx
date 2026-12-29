import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { IconArrowUpRight, IconSparkles, IconUpload } from '@tabler/icons-react'
import AiProposalProgress from './AiProposalProgress'
import { layoutStarters, reportStarters, reportTemplate, previewHelp } from './reportStarters'
import './launch.css'

const ideas = [
    [
        'Weekly GTM review',
        'Pipeline, renewals and actions',
        'Build a GTM dashboard for my weekly leadership meeting. Show upcoming renewals in the next 30 days, revenue exposure, regional performance, customer risk and immediate actions with owners.'
    ],
    [
        'Customer health',
        'Engagement, usage and risk',
        'Show me changes in customer health over the last quarter. Compare product usage and engagement by account. Highlight customers at risk and the next recorded action.'
    ],
    [
        'Renewal outlook',
        'Deadlines, value and owners',
        'Which renewals need attention in the next 90 days? Group value by month, compare regions and list the highest risk renewals with dates and owners.'
    ]
]

function Sketch({ index }) {
    return (
        <svg aria-hidden='true' viewBox='0 0 210 64' fill='none'>
            {[12, 32, 52].map((y) => (
                <path d={'M0 ' + y + 'H210'} key={y} stroke='currentColor' opacity='.12' />
            ))}
            {index === 0 && (
                <>
                    {[11, 24, 15, 30, 23, 37, 45, 27, 39, 52, 36, 43].map((h, i) => (
                        <rect
                            key={i}
                            x={3 + i * 17}
                            y={58 - h}
                            width='11'
                            height={h}
                            rx='3'
                            fill='currentColor'
                            opacity={0.28 + i * 0.06}
                        />
                    ))}
                    <path
                        d='M4 40L26 29L44 33L62 21L80 22L110 13L142 26L165 21L204 4'
                        stroke='#afefe5'
                        strokeWidth='2.3'
                        strokeLinejoin='round'
                    />
                </>
            )}
            {index === 1 && (
                <>
                    <path d='M0 44Q19 48 40 30T79 31T123 18T164 26T210 13V62H0Z' fill='currentColor' opacity='.12' />
                    <path d='M0 44Q19 48 40 30T79 31T123 18T164 26T210 13' stroke='currentColor' strokeWidth='2.5' />
                    <path d='M0 26Q20 24 44 41T90 40T135 37T178 42T210 39' stroke='#c9afff' strokeWidth='2' strokeDasharray='4 4' />
                </>
            )}
            {index === 2 && (
                <>
                    <circle cx='35' cy='32' r='23' stroke='currentColor' strokeWidth='10' opacity='.18' />
                    <circle
                        cx='35'
                        cy='32'
                        r='23'
                        stroke='currentColor'
                        strokeWidth='10'
                        strokeDasharray='91 55'
                        transform='rotate(-90 35 32)'
                    />
                    <circle
                        cx='35'
                        cy='32'
                        r='23'
                        stroke='#afaaff'
                        strokeWidth='10'
                        strokeDasharray='23 122'
                        transform='rotate(150 35 32)'
                    />
                    {[112, 78, 52].map((w, i) => (
                        <rect key={i} x='85' y={10 + i * 18} width={w} height='8' rx='4' fill='currentColor' opacity={1 - i * 0.25} />
                    ))}
                </>
            )}
        </svg>
    )
}
Sketch.propTypes = { index: PropTypes.number.isRequired }

export default function DashboardLaunch({ harnesses, selected, choose, preview, catalog, onReview, prepare, initial, openFile }) {
    const [text, setText] = useState(initial)
    const [error, setError] = useState('')
    const [starter, setStarter] = useState(null)
    const [pending, setPending] = useState(false)
    const input = useRef()
    const request = useRef()
    useEffect(() => () => request.current?.abort(), [])
    const ready = selected && harnesses.some((h) => h.name === selected)
    async function submit(e, useAI = false) {
        e.preventDefault()
        if (!text.trim() || request.current) return
        if (!harnesses.length) return openFile(text.trim())
        if (!ready) return
        const controller = new AbortController()
        request.current = controller
        setPending(true)
        setError('')
        try {
            const question = text.trim()
            const template = starter && !useAI && catalog ? reportTemplate(starter, await catalog(selected, controller.signal)) : null
            if (controller.signal.aborted) return
            const { data } = await preview(
                { harness: selected, question, ...(template || { discover: true, sources: [], maxCards: 12 }) },
                controller.signal
            )
            if (!controller.signal.aborted) onReview({ ...data, question, fromReport: !!template })
        } catch (err) {
            if (!controller.signal.aborted) setError(previewHelp(err))
        } finally {
            if (!controller.signal.aborted) {
                request.current = null
                setPending(false)
            }
        }
    }
    return (
        <section className='df-launch' aria-labelledby='df-prompt-heading'>
            <h2 id='df-prompt-heading'>
                What do you want to <em>track?</em>
            </h2>
            <p>Ask a question or start with a report. Check the numbers before saving a private draft.</p>
            {!!harnesses.length && (
                <div className='df-report-choices' role='group' aria-label='Report starters'>
                    {reportStarters.map((report) => (
                        <button
                            type='button'
                            key={report.id}
                            disabled={pending}
                            aria-pressed={starter === report}
                            onClick={() => {
                                setText(report.question)
                                setStarter(report)
                                setError('')
                                input.current.focus()
                            }}
                        >
                            {report.name}
                            <IconArrowUpRight size={15} aria-hidden='true' />
                        </button>
                    ))}
                </div>
            )}
            <div className='df-report-choices' role='group' aria-label='Dashboard templates'>
                {layoutStarters.map((starter) => (
                    <a key={starter.id} href={'/dashflows?layout=' + starter.id} title={starter.does}>
                        {starter.name}
                    </a>
                ))}
            </div>
            {!harnesses.length && (
                <div className='df-no-model'>
                    Choose <strong>Use my data</strong> for a file or saved dataset. Describe your dashboard first to use a workspace chat
                    model.
                </div>
            )}
            <form onSubmit={submit}>
                <textarea
                    ref={input}
                    aria-label='Dashboard request'
                    rows={3}
                    maxLength={2000}
                    value={text}
                    disabled={pending}
                    placeholder='Show me upcoming renewals, which accounts are at risk and who needs to act…'
                    onChange={(e) => {
                        setText(e.target.value)
                        setStarter(null)
                        setError('')
                    }}
                    onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) submit(e)
                    }}
                />
                <div className='df-compose'>
                    <button type='button' className='df-upload-trigger' disabled={pending} onClick={() => openFile(text.trim())}>
                        <IconUpload size={16} />
                        Use my data
                    </button>
                    {!!harnesses.length && (
                        <>
                            {' '}
                            <label>
                                Harness
                                <select
                                    value={ready ? selected : ''}
                                    disabled={pending || !harnesses.length}
                                    onChange={(e) => {
                                        choose(e.target.value)
                                        setError('')
                                    }}
                                >
                                    <option value='' disabled>
                                        {harnesses.length ? 'Choose a harness' : 'No harness available'}
                                    </option>
                                    {harnesses.map(({ name }) => (
                                        <option key={name}>{name}</option>
                                    ))}
                                </select>
                            </label>
                            <button type='button' disabled={!ready || pending} onClick={() => onReview({ guided: true, question: text })}>
                                Guide me
                            </button>
                        </>
                    )}
                    {pending ? (
                        <button
                            type='button'
                            onClick={() => {
                                request.current.abort()
                                request.current = null
                                setPending(false)
                            }}
                        >
                            Cancel preview
                        </button>
                    ) : (
                        <button type='submit' disabled={!text.trim() || (!!harnesses.length && !ready)}>
                            <IconSparkles size={18} />
                            {harnesses.length ? 'Preview dashboard' : 'Choose data for this request'}
                        </button>
                    )}
                </div>
                {!pending && !!harnesses.length && (
                    <div className='df-next-step' role='status'>
                        {!ready
                            ? 'Choose a harness above to connect your team’s data, or select Use my data for a file.'
                            : !text.trim()
                            ? 'Type a question or pick a report to enable Preview dashboard.'
                            : starter
                            ? 'Preview checks the report against your approved sources. Edit the question to customize it with AI.'
                            : 'Preview checks your request before you save. You can change or remove any card.'}
                    </div>
                )}
                {pending && (
                    <AiProposalProgress
                        label='Preparing your dashboard preview'
                        waitHint='Still waiting on the preview. You can cancel and narrow the question to one measure or date range. Your text will stay here.'
                        detail={selected + ' is checking approved sources for your request.'}
                    />
                )}
            </form>
            <small>Your request and field descriptions go to the model. Data rows stay out of the prompt.</small>
            {error && (
                <div className='df-preview-error' role='alert'>
                    <strong>Preview couldn’t finish</strong>
                    <p>{error}</p>
                    <button disabled={pending} onClick={(e) => submit(e)}>
                        Retry preview
                    </button>
                    {starter && (
                        <button disabled={pending} onClick={(e) => submit(e, true)}>
                            Try with AI
                        </button>
                    )}
                    <button disabled={pending} onClick={() => openFile(text.trim())}>
                        Use a file instead
                    </button>
                    {prepare && (
                        <button disabled={pending} onClick={() => prepare(text)}>
                            Prepare a source
                        </button>
                    )}
                </div>
            )}
            <h3>Try a starting point</h3>
            <div className='df-ideas'>
                {ideas.map(([name, detail, prompt], i) => (
                    <button
                        key={name}
                        disabled={pending}
                        aria-pressed={text === prompt}
                        onClick={() => {
                            setText(prompt)
                            setStarter(null)
                            setError('')
                            input.current.focus()
                        }}
                    >
                        <Sketch index={i} />
                        <strong>
                            {name}
                            <IconArrowUpRight size={18} />
                        </strong>
                        <span>{detail}</span>
                    </button>
                ))}
            </div>
        </section>
    )
}
DashboardLaunch.propTypes = {
    harnesses: PropTypes.array.isRequired,
    selected: PropTypes.string,
    choose: PropTypes.func.isRequired,
    preview: PropTypes.func.isRequired,
    catalog: PropTypes.func,
    onReview: PropTypes.func.isRequired,
    prepare: PropTypes.func,
    openFile: PropTypes.func.isRequired,
    initial: PropTypes.string.isRequired
}
