import { useEffect, useState, useCallback } from 'react'

// A tab-local recovery copy never contains a result set, grant list or public link.
export function useDraftTools({ key, definition, revision, dirty, restore }) {
    const [past, setPast] = useState([])
    const [future, setFuture] = useState([])
    const [saved, setSaved] = useState(false)
    const [backup, setBackup] = useState(null)
    const [olderCopy, setOlderCopy] = useState(null)
    const clear = () => {
        setSaved(false)
        setBackup(null)
        setOlderCopy(null)
        if (key)
            try {
                sessionStorage.removeItem(key)
            } catch {
                /* Private tab storage may be disabled. */
            }
    }
    const reset = useCallback(() => {
        setPast([])
        setFuture([])
    }, [])
    useEffect(() => {
        reset()
        setBackup(null)
        setOlderCopy(null)
        setSaved(false)
        if (!key) return
        try {
            const item = JSON.parse(sessionStorage.getItem(key))
            if (item && Date.now() - item.at < 86400000 && Array.isArray(item.definition?.cards) && !item.definition.audience) {
                if (item.revision === revision) setBackup(item.definition)
                else if (item.revision < revision) setOlderCopy(item.definition)
            }
        } catch {
            /* Recovery is optional. */
        }
    }, [key, revision, reset])
    useEffect(() => {
        if (!key || !dirty || backup) return
        try {
            const { audience, ...layout } = definition
            if (audience) {
                sessionStorage.removeItem(key)
                setSaved(false)
                return
            }
            sessionStorage.setItem(key, JSON.stringify({ definition: layout, revision, at: Date.now() }))
            setSaved(true)
        } catch {
            setSaved(false)
        }
    }, [definition, key, dirty, revision, backup])
    return {
        saved,
        olderCopy,
        clear,
        reset,
        backup,
        remember: () => {
            setPast((p) => [...p.slice(-39), definition])
            setFuture([])
        },
        undo: past.length
            ? () => {
                  setFuture((f) => [...f, definition])
                  restore(past.at(-1))
                  setPast((p) => p.slice(0, -1))
              }
            : null,
        redo: future.length
            ? () => {
                  setPast((p) => [...p, definition])
                  restore(future.at(-1))
                  setFuture((f) => f.slice(0, -1))
              }
            : null
    }
}
