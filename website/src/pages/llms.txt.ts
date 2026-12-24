import { REPO_URL, SITE_URL } from '../../scripts/site-config.mjs'
import { releaseVersion } from '../../scripts/release-version.mjs'
import primer from '../data/cli-primer.json'

export function GET() {
    const version = releaseVersion()
    const source = REPO_URL + '/blob/v' + version + '/packages/cli'
    const types = ['chatflow', 'harness', 'dashflow']
    const steps = [
        '# Cuttlely ' + version,
        '',
        '> Build and review JSON projects locally. Ask the workspace owner which server, workspace and operations are authorized before running remote commands.',
        '',
        '## Local work with Node.js 20+',
        '- [CLI project instructions](' + source + '/AGENTS.md)',
        '- [Starter ZIP](' + SITE_URL + '/downloads/cuttlely-cli-primer-' + primer.version + '.zip)',
        ...types.map((type) => '- [' + type + ' schema](' + source + '/schemas/' + type + '.schema.json)'),
        '- [Coding agents](' + SITE_URL + '/docs/how-to/cli-coding-agents/)',
        '- [CLI commands and receipts](' + SITE_URL + '/docs/how-to/developer-cli/)',
        '',
        'In the extracted primer, read AGENTS.md. Use npx --yes cuttlely@' + version + ' project inspect examples/chatflow.json.',
        'Edit a copy. Use project validate on it and project diff against the original. These checks do not execute the model.',
        '',
        '## Authorized workspace work',
        '- [Connect your CLI](' + SITE_URL + '/docs/how-to/connect-cli/)',
        '- [Query Lab](' + SITE_URL + '/docs/how-to/query-lab/)',
        '- [Runtime API](' + SITE_URL + '/docs/api/)',
        '',
        'Keep credentials out of project files. Use project create for a new private draft with the required grants. Use project test with its saved receipt and safe fixtures. A test can run tools and incur costs.',
        'Review Query Lab contracts with the owner. A passing test does not approve a metric or authorize publication.',
        'Stop before publication unless explicitly authorized. Treat production execution as a separate operation.',
        ''
    ]
    return new Response(steps.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
