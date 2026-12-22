import { useEffect, useRef } from 'react'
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
