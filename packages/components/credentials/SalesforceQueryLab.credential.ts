import { INodeCredential, INodeParams } from '../src/Interface'

class SalesforceQueryLab implements INodeCredential {
    label = 'Salesforce Query Lab'
    name = 'SalesforceQueryLab'
    version = 1.0
    description =
        'Use a read-only Salesforce OAuth access token. Enter only the prefix before .my.salesforce.com and up to 20 approved object API names.'
    inputs: INodeParams[] = [
        { label: 'My Domain prefix', name: 'myDomain', type: 'string', placeholder: 'company' },
        { label: 'Approved objects (comma-separated)', name: 'objects', type: 'string', placeholder: 'Account,Opportunity' },
        { label: 'OAuth access token', name: 'accessToken', type: 'password' }
    ]
}

module.exports = { credClass: SalesforceQueryLab }
