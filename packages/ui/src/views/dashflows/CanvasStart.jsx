import PropTypes from 'prop-types'
import { IconDatabase, IconArrowUpRight, IconFileSpreadsheet, IconShieldCheck, IconTrendingDown, IconListCheck } from '@tabler/icons-react'
import { reportStarters } from './reportStarters'

const reviews = {
    risk: { Icon: IconShieldCheck, text: 'See which renewals need attention in 7, 30 and 90 days.' },
    churn: { Icon: IconTrendingDown, text: 'Review last quarter’s losses, baseline and retention.' },
    actions: { Icon: IconListCheck, text: 'Find stalled deals, warning signs and next steps.' }
}
const examples = [
    ['donut', 'Risk by region', 'Revenue at risk by region'],
    [
        'table',
        'Renewals over $100K',
        'List open renewals over $100K renewal ACV in the next 90 days across all regions. Include account, date and renewal ACV.'
    ],
    ['trend', 'Monthly sales', 'Show monthly closed-won ACV by close date this calendar year.']
]
export default function CanvasStart({ onReview, onExample, onFile, onDatabase, noSources }) {
    return (
        <section className='vs-welcome' aria-label='Start a dashboard'>
            <h2>What do you want to see?</h2>
            <p>
                {noSources
                    ? onDatabase
                        ? 'Choose a database or use a spreadsheet. We’ll help you pick a question and a chart.'
                        : onFile
                        ? 'Start with a spreadsheet or try the sample sales data.'
                        : 'Ask your workspace owner to share a source for this dashboard.'
                    : 'Choose a starting point, drag in a chart or ask your own question.'}
            </p>
            {!noSources && (
                <>
                    <div className='vs-reviews'>
                        {reportStarters.map((starter) => {
                            const { Icon, text } = reviews[starter.id]
                            return (
                                <button key={starter.id} onClick={() => onReview(starter)} aria-label={'Start ' + starter.name}>
                                    <span>
                                        <Icon size={23} />
                                        <IconArrowUpRight size={17} />
                                    </span>
                                    <strong>{starter.name}</strong>
                                    <small>{text}</small>
                                </button>
                            )
                        })}
                    </div>
                    <div className='vs-ideas'>
                        {examples.map(([kind, label, question]) => (
                            <button key={kind} onClick={() => onExample(kind, question)}>
                                {label}
                            </button>
                        ))}
                    </div>
                </>
            )}
            {onDatabase && (
                <button type='button' className='vs-start-database' onClick={onDatabase}>
                    <IconDatabase size={19} />
                    Build from PostgreSQL
                    <IconArrowUpRight size={16} />
                </button>
            )}
            {onFile && (
                <button className='vs-start-file' onClick={onFile}>
                    <IconFileSpreadsheet size={18} />
                    Use a spreadsheet or try sample data
                </button>
            )}
        </section>
    )
}
CanvasStart.propTypes = {
    onReview: PropTypes.func.isRequired,
    onExample: PropTypes.func.isRequired,
    onFile: PropTypes.func,
    onDatabase: PropTypes.func,
    noSources: PropTypes.bool
}
