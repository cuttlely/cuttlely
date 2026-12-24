import { INodeCredential, INodeParams } from '../src/Interface'

class DatabricksQueryLab implements INodeCredential {
    label = 'Databricks Query Lab'
    name = 'DatabricksQueryLab'
    version = 1.0
    description =
        'Opt in to one SQL warehouse, catalog and 1 to 20 schemas. Use a Databricks service principal with read access. A live Databricks check is outstanding.'
    inputs: INodeParams[] = [
        { label: 'Workspace host', name: 'host', type: 'string', placeholder: 'dbc-example.cloud.databricks.com' },
        { label: 'SQL warehouse ID', name: 'warehouseId', type: 'string' },
        { label: 'Catalog', name: 'catalog', type: 'string' },
        { label: 'Allowed schemas (comma separated, 1 to 20)', name: 'schemas', type: 'string', placeholder: 'sales,reporting' },
        { label: 'Service-principal client ID', name: 'clientId', type: 'string' },
        { label: 'Client secret', name: 'clientSecret', type: 'password' }
    ]
}

module.exports = { credClass: DatabricksQueryLab }
