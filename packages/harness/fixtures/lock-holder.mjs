import { mock } from 'node:test'
import { acquireTurn, database, startTurnRenewal } from '../lock.mjs'

const [mode, chatId, origin] = process.argv.slice(2)
let clock = Number(origin)
mock.method(Date, 'now', () => clock)
const name = 'crash-lease'
if (mode === 'hold') {
    const held = acquireTurn(name, chatId)
    const row = () => database().prepare('SELECT * FROM turns WHERE session_key = ?').get(held.key)
    startTurnRenewal(held)
    const initial = row()
    process.send({ type: 'held', ...initial })
    process.on('message', (instant) => {
        clock = instant
    })
    let reported = false
    setInterval(() => {
        if (!reported && row().expires_at > initial.expires_at) {
            reported = true
            process.send({ type: 'renewed', ...row() })
        }
    }, 10)
} else {
    // A fresh database open, like boot, does not delete another process's turns.
    process.send({ type: 'opened', rows: database().prepare('SELECT * FROM turns').all() })
    process.on('message', (instant) => {
        clock = instant
        try {
            const held = acquireTurn(name, chatId)
            process.send({ held })
        } catch (error) {
            process.send({ code: error.code, message: error.message })
        }
    })
}
