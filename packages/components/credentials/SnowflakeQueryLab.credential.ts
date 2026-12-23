import { INodeCredential, INodeParams } from '../src/Interface'

class SnowflakeQueryLab implements INodeCredential {
    label = 'Snowflake Query Lab'
    name = 'SnowflakeQueryLab'
    version = 1.0
    description = 'Use an OAuth access token for a read-only Snowflake role. Enter database, warehouse and role names in their stored case.'
    inputs: INodeParams[] = [
        { label: 'Account identifier', name: 'account', type: 'string', placeholder: 'org-account' },
        { label: 'Database', name: 'database', type: 'string', placeholder: 'ANALYTICS' },
        { label: 'Warehouse', name: 'warehouse', type: 'string', placeholder: 'REPORTING_WH' },
        { label: 'Role', name: 'role', type: 'string', optional: true },
        { label: 'OAuth access token', name: 'accessToken', type: 'password' }
    ]
}

module.exports = { credClass: SnowflakeQueryLab }
