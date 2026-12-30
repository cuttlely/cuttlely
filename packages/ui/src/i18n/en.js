// English UI strings, by key. Another locale is a catalog with the same keys.
const en = {
    'hero.headline': 'Your applications deserve agents.',
    'hero.tagline': 'Context-aware agent orchestration. Open source, Apache-2.0.',
    'demo.needsKey': 'Add a model key first',
    'demo.needsKeyAskAdmin': 'Ask an admin to add a model key',
    'chatflows.empty.body': 'No chatflows yet. Pick Chat / simple AI app above, or start from a template.',
    'harnesses.empty.title': 'No agent teams yet.',
    'harnesses.empty.body': 'Start one from a template or with Build with AI, then call it from your app.',
    'setup.code.label': 'Setup code',
    'setup.code.help.intro':
        'Cuttlely printed a one-time setup code when it started, on the line that begins with Setup code. Use the steps for how you installed it.',
    'setup.code.help.command': "docker compose logs {service} | grep 'Setup code'",
    'setup.code.help.docker.title': 'Docker Compose',
    'setup.code.help.docker.note': 'Run this in the folder that holds your docker-compose.yml.',
    'setup.code.help.cli.title': 'npx / CLI',
    'setup.code.help.cli.command': 'npx cuttlely logs',
    'setup.code.help.cli.note': 'Run this on the machine where you ran npx cuttlely start, then find the Setup code line.',
    'setup.code.help.render.title': 'Render',
    'setup.code.help.render.note':
        'Open the Render Dashboard, select the cuttlely web service, then open Logs. Search the logs for the text below and copy the code on that line.',
    'setup.code.help.render.search': 'Setup code',
    'setup.code.help.copied': 'Copied.',
    'setup.code.help.copyFailed': 'Select the text and press Ctrl+C or ⌘C.',
    'setup.code.continue': 'Continue',
    'setup.code.required': 'Enter the setup code.',
    'setup.owner.notSignedIn': 'The account was created, but this browser is not signed in. Open the sign-in page.',
    'setup.owner.submit': 'Create account',
    'setup.owner.saving': 'Creating the account',
    'setup.closed.notOpen': 'This server is not waiting for setup. Sign in instead.',
    'itWorked.next': 'It worked! Next: share this flow via API / embed it →',
    'itWorked.share': 'Share via API',
    'itWorked.star': 'Star on GitHub',
    'itWorked.dismiss': 'Dismiss',
    'signIn.notConfigured': 'Sign-in is not configured.',
    'signIn.openSetup': 'Open setup',
    'signIn.turnMethodOn': 'If accounts already exist, turn the password sign-in or AuthKit back on, then restart.'
}

export default en
