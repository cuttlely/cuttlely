import { INodeParams, INodeCredential } from '../src/Interface'

class PostgresUrl implements INodeCredential {
    label: string
    name: string
    version: number
    description: string
    inputs: INodeParams[]

    constructor() {
        this.label = 'Postgres URL'
        this.name = 'PostgresUrl'
        this.version = 1.0
        this.inputs = [
            {
                label: 'Postgres URL',
                name: 'postgresUrl',
                type: 'url',
                placeholder: 'postgresql://localhost/mydb'
            },
            {
                label: 'Allow private dashboard summaries',
                name: 'allowDashboardSummaries',
                type: 'boolean',
                default: false,
                optional: true,
                description:
                    'Let the organization owner browse readable tables and run counts or sums for personal snapshots. Use a dedicated read-only login with access only to reporting data.'
            }
        ]
    }
}

module.exports = { credClass: PostgresUrl }
