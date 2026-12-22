import { createElement, useContext, useEffect, useRef } from 'react'
import PropTypes from 'prop-types'
import { UNSAFE_DataRouterContext } from 'react-router'
import { useBlocker } from 'react-router-dom'

// Asks the browser to confirm a reload, tab close or full-page navigation while there are unsaved changes.
// Browsers show their own wording; the message is only used where a browser still reads returnValue.
export function guardBeforeUnload(target, message) {
    const onBeforeUnload = (event) => {
        event.preventDefault()
        event.returnValue = message
        return message
    }
    target.addEventListener('beforeunload', onBeforeUnload)
    return () => target.removeEventListener('beforeunload', onBeforeUnload)
}

// Asks before leaving the page while `when` is true, for example a canvas with unsaved changes. useBlocker covers
// navigation inside the app (links, Back, browser back); the beforeunload guard covers reload, closing the tab and
// leaving the app.
//
// A router supports only one blocker, so a page that needs its own question for blocked navigation (for example
// Query Lab selection edits) passes `intercept(blocker)`, which returns true when it shows that question itself.
// Otherwise the usual window.confirm is used. `guardUnload` adds the beforeunload guard for changes that do not
// mark the canvas dirty.
export function usePrompt(message, when = true, { intercept = null, guardUnload = false } = {}) {
    const blocker = useBlocker(when)
    const interceptRef = useRef(intercept)
    interceptRef.current = intercept

    useEffect(() => {
        if (blocker.state !== 'blocked') return
        if (interceptRef.current?.(blocker)) return
        if (window.confirm(message)) blocker.proceed()
        else blocker.reset()
    }, [blocker, message])

    const unload = when || guardUnload
    useEffect(() => {
        if (!unload) return undefined
        return guardBeforeUnload(window, message)
    }, [unload, message])
}

// Blocks navigation inside the app (links, Back, browser Back) while `when` is true and asks `message` with
// window.confirm. Confirming leaves; cancelling stays on the page. Unlike usePrompt it does not add a beforeunload
// guard, for pages that already register their own, and it does nothing outside a data router.
//
// `when` may also be a function of the pending navigation, read when the navigation happens, so a page can let
// through a navigation that follows an acknowledged save even before React commits the saved state. `onProceed`
// runs when the user confirms leaving, for example to drop a recovery copy that is no longer needed.
function DataRouterExitGuard({ message, when, onProceed }) {
    const blocker = useBlocker(when)
    const proceedRef = useRef(onProceed)
    proceedRef.current = onProceed
    useEffect(() => {
        if (blocker.state !== 'blocked') return
        if (window.confirm(message)) {
            proceedRef.current?.()
            blocker.proceed()
        } else blocker.reset()
    }, [blocker, message])
    return null
}

export function RouterExitGuard({ message, when = true, onProceed }) {
    const dataRouter = useContext(UNSAFE_DataRouterContext)
    if (!dataRouter) return null
    return createElement(DataRouterExitGuard, { message, when, onProceed })
}

DataRouterExitGuard.propTypes = {
    message: PropTypes.string,
    when: PropTypes.oneOfType([PropTypes.bool, PropTypes.func]),
    onProceed: PropTypes.func
}

RouterExitGuard.propTypes = {
    message: PropTypes.string,
    when: PropTypes.oneOfType([PropTypes.bool, PropTypes.func]),
    onProceed: PropTypes.func
}
