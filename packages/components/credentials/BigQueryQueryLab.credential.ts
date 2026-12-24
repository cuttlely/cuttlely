import { INodeCredential, INodeParams } from '../src/Interface'

class BigQueryQueryLab implements INodeCredential {
    label = 'BigQuery Query Lab'
    name = 'BigQueryQueryLab'
    version = 1.0
    description =
        'Opt in to one project and specific datasets in one location. Use a service account with read-only dataset access and permission to create query jobs. A live BigQuery check is outstanding.'
    inputs: INodeParams[] = [
        { label: 'Project ID', name: 'project', type: 'string', placeholder: 'analytics-project' },
        { label: 'Allowed datasets (comma separated)', name: 'datasets', type: 'string', placeholder: 'reporting,sales' },
        { label: 'Location', name: 'location', type: 'string', placeholder: 'US' },
        { label: 'Service-account JSON key', name: 'serviceAccount', type: 'password' },
        {
            label: 'Scan-byte budget',
            name: 'maximumBytesBilled',
            type: 'number',
            default: 100000000,
            description:
                'Maximum bytes billed per query: 1 to 10,000,000,000. Default 100,000,000 bytes. A row limit alone does not bound bytes scanned.'
        }
    ]
}

module.exports = { credClass: BigQueryQueryLab }
