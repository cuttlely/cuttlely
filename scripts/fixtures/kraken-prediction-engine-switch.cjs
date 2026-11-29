// Loaded only by the signed prediction test in a temporary full installation.
const fs = require('node:fs')
const path = require('node:path')

const dir = process.env.CUTTLELY_DATA_DIR
const supervisor = path.join(dir, 'hermes-supervisor.json')
const receipt = path.join(dir, 'qa-engine-selection')
const initial = process.env.CUTTLELY_NATIVE_PRIME_TEAMS
let priorState
let bundled = false
process.on('SIGUSR2', () => {
    if (!bundled) {
        priorState = fs.existsSync(supervisor) ? fs.readFileSync(supervisor) : null
        delete process.env.CUTTLELY_NATIVE_PRIME_TEAMS
        fs.writeFileSync(supervisor, JSON.stringify({ state: 'down' }))
    } else {
        process.env.CUTTLELY_NATIVE_PRIME_TEAMS = initial
        if (priorState) fs.writeFileSync(supervisor, priorState)
        else fs.rmSync(supervisor, { force: true })
    }
    bundled = !bundled
    fs.writeFileSync(receipt + '.tmp', bundled ? 'bundled' : 'native')
    fs.renameSync(receipt + '.tmp', receipt)
})
