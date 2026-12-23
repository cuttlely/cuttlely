import { renderToStaticMarkup } from 'react-dom/server'
import QueryEvidence from './QueryEvidence'
it('keeps raw data out of review warnings and displays only supplied provenance', () => {
    expect(renderToStaticMarkup(<QueryEvidence />)).toBe('')
    const evidence = {
        queryReview: [{ specialist: 'Sales', revision: 4, sql: 'secret-query' }],
        answerLineage: [{ pin: 'pq_net', metricLabel: 'Net sales', revision: 4, sources: ['public.orders'], credential: 'secret-id' }]
    }
    const html = renderToStaticMarkup(<QueryEvidence evidence={evidence} />)
    expect(html).toContain('Net sales')
    expect(html).toContain('public.orders')
    expect(html).toContain('could not match')
    expect(html).not.toContain('secret')
})
