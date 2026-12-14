import PropTypes from 'prop-types'
import { IconArrowUpRight } from '@tabler/icons-react'
import { attention } from './business'

export default function Attention({ nodes, inspect }) {
    const signals = nodes
        .map(({ data: { card, snapshot } }) => ({ card, snapshot, signal: attention(card, snapshot) }))
        .filter((s) => s.signal)
    if (!signals.length) return null
    return (
        <section aria-label='Worth a look' className='df-attention'>
            <h2>Worth a look</h2>
            <div>
                {signals.map(({ signal, card, snapshot }) => (
                    <button key={card.id} onClick={() => inspect(card, snapshot)} aria-label={'Inspect signal for ' + card.title}>
                        <small>
                            {signal.label}
                            <IconArrowUpRight size={16} />
                        </small>
                        <strong>{card.title}</strong>
                        <span>{signal.detail}</span>
                        <span>
                            {snapshot.source?.observation?.last
                                ? 'Source through ' + snapshot.source.observation.last
                                : 'Source date unavailable'}{' '}
                            · Inspect evidence
                        </span>
                    </button>
                ))}
            </div>
        </section>
    )
}
Attention.propTypes = { nodes: PropTypes.array.isRequired, inspect: PropTypes.func.isRequired }
