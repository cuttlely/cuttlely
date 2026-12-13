import { INodeParams, INodeCredential } from '../src/Interface'

class BoxOAuth2 implements INodeCredential {
    label: string
    name: string
    version: number
    inputs: INodeParams[]
    description: string

    constructor() {
        this.label = 'Box OAuth2'
        this.name = 'boxOAuth2'
        this.version = 1.0
        this.description =
            "User OAuth 2.0 for Box. In the Box developer console, create a Custom App with user authentication (OAuth 2.0), set the redirect URL to this server's /api/v1/oauth2-credential/callback, and turn on the content scopes you need. Read all files and folders is enough for search and ingest. Add read and write only if a flow will upload. Submit the app for admin approval when your enterprise requires it. Paste the client id and secret here, then connect. This credential is not a Box service account. Tokens stay in the credential record for this workspace."
        this.inputs = [
            {
                label: 'Authorization URL',
                name: 'authorizationUrl',
                type: 'string',
                default: 'https://account.box.com/api/oauth2/authorize'
            },
            {
                label: 'Access Token URL',
                name: 'accessTokenUrl',
                type: 'string',
                default: 'https://api.box.com/oauth2/token'
            },
            {
                label: 'Client ID',
                name: 'clientId',
                type: 'string'
            },
            {
                label: 'Client Secret',
                name: 'clientSecret',
                type: 'password'
            },
            {
                label: 'Connection kind',
                name: 'connectionKind',
                type: 'options',
                description:
                    "User means the person who connects. Shared means one connected account is used for everyone who runs the flow. A shared connection does not check each person's own Box access.",
                options: [
                    { label: 'User', name: 'user', description: 'Uses the Box access of the person who connects.' },
                    {
                        label: 'Shared team',
                        name: 'shared',
                        description: "One account for the team. It does not apply each person's own Box permissions."
                    }
                ],
                default: 'user'
            },
            {
                label: 'Additional Parameters',
                name: 'additionalParameters',
                type: 'string',
                default: '',
                hidden: true
            },
            {
                label: 'Scope',
                name: 'scope',
                type: 'string',
                hidden: true,
                default: '',
                description: 'Leave empty to use the scopes configured on the Box app.'
            }
        ]
    }
}

module.exports = { credClass: BoxOAuth2 }
