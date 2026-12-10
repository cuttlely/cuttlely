import { HarnessError } from './errors.mjs'

export function validateRunMode(name, mode = 'router', images) {
    if (mode !== 'router' && mode !== 'agent') {
        throw new HarnessError('bad_mode', 'mode must be "router" or "agent".')
    }
    if (mode === 'agent' && images != null && (!Array.isArray(images) || images.length > 0)) {
        throw new HarnessError('bad_images', 'mode "agent" does not accept images yet; use router mode')
    }
    if (mode === 'agent' && String(name).toLowerCase() === 'default') {
        throw new HarnessError(
            'bad_name',
            `Harness "${name}" cannot run in agent mode: the runtime reserves the profile name "default". Rename the harness to use agent mode.`
        )
    }
    return mode
}
