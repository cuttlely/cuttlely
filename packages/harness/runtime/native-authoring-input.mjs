import { HarnessError } from '../errors.mjs'

// Only renderer input validation before dispatch may request a corrected model turn.
// Authority failures and errors after execution retain their original fail-closed path.
export class NativeAuthoringInputError extends HarnessError {
    constructor(message) {
        super('native_unsupported', message)
    }
}
