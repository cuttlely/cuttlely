import { useCallback, useEffect, useRef, useState } from 'react'
import { mount } from '@cuttlely/chat'

// API
import chatflowsApi from '@/api/chatflows'

// Project import
import ChatbotUnlockCard from './ChatbotUnlockCard'

// Const
import { baseURL } from '@/store/constant'

// ==============================|| Chatbot ||============================== //

// The shared chat link (/chatbot/:id). The chat itself is Cuttlely's own widget (packages/chat-widget).
// This page only decides whether the visitor may open it: the flow must be public (or the visitor signed in to its
// workspace) and must not need an API key. Otherwise the widget shows its private or not-found state.
const blockedFor = (error, chatflow) => {
    if (error) return error?.response?.status === 404 ? 'missing' : 'private'
    if (!chatflow) return 'missing'
    if (chatflow.hasApiKey || chatflow.apikeyid) return 'private'
    return null
}

const overrideConfigOf = (chatflow) => {
    try {
        const parsed = chatflow?.chatbotConfig ? JSON.parse(chatflow.chatbotConfig) : {}
        return parsed?.overrideConfig && typeof parsed.overrideConfig === 'object' ? parsed.overrideConfig : undefined
    } catch {
        return undefined
    }
}

const unlockStorageKey = (chatflowId) => `cuttlely-chat-unlock:${baseURL}:${chatflowId}`

const readStoredToken = (chatflowId) => {
    if (!chatflowId) return ''
    try {
        return sessionStorage.getItem(unlockStorageKey(chatflowId)) || ''
    } catch {
        return ''
    }
}

const writeStoredToken = (chatflowId, token) => {
    if (!chatflowId) return
    try {
        if (token) sessionStorage.setItem(unlockStorageKey(chatflowId), token)
        else sessionStorage.removeItem(unlockStorageKey(chatflowId))
    } catch {
        // Storage blocked or unavailable.
    }
}

const ChatbotFull = () => {
    const URLpath = document.location.pathname.toString().split('/')
    const chatflowId = URLpath[URLpath.length - 1] === 'chatbot' ? '' : URLpath[URLpath.length - 1]
    const hostRef = useRef(null)
    const [access, setAccess] = useState(null)
    const [locked, setLocked] = useState(null)
    const [unlockToken, setUnlockToken] = useState(() => readStoredToken(chatflowId))
    const unlockTokenRef = useRef(unlockToken)
    unlockTokenRef.current = unlockToken
    const [reloadTick, setReloadTick] = useState(0)

    useEffect(() => {
        let cancelled = false
        chatflowsApi
            .getSpecificChatflowFromPublicEndpoint(chatflowId, unlockTokenRef.current)
            .then((response) => {
                if (cancelled) return
                const data = response?.data
                if (typeof data?.unlockToken === 'string' && data.unlockToken) {
                    writeStoredToken(chatflowId, data.unlockToken)
                    setUnlockToken(data.unlockToken)
                }
                setLocked(null)
                setAccess({ chatflow: data, blocked: blockedFor(null, data) })
            })
            .catch((error) => {
                if (cancelled) return
                if (error?.response?.status === 401 && error?.response?.data?.passwordRequired === true) {
                    writeStoredToken(chatflowId, '')
                    setUnlockToken('')
                    setAccess(null)
                    setLocked({ title: error.response.data.title || 'Protected chat' })
                    return
                }
                setLocked(null)
                setAccess({ chatflow: null, blocked: blockedFor(error, null) })
            })
        return () => {
            cancelled = true
        }
    }, [chatflowId, reloadTick])

    const handleUnlocked = useCallback(
        (data) => {
            const nextToken = typeof data?.unlockToken === 'string' ? data.unlockToken : ''
            if (nextToken) {
                writeStoredToken(chatflowId, nextToken)
                setUnlockToken(nextToken)
            }
            setLocked(null)
            setReloadTick((n) => n + 1)
        },
        [chatflowId]
    )

    const handleWidgetLocked = useCallback(
        (info) => {
            writeStoredToken(chatflowId, '')
            setUnlockToken('')
            setAccess(null)
            setLocked({ title: info?.title || access?.chatflow?.name || 'Protected chat' })
        },
        [chatflowId, access?.chatflow?.name]
    )

    useEffect(() => {
        if (locked || !access || !hostRef.current || !chatflowId) return undefined
        if (access.chatflow?.name) document.title = access.chatflow.name
        const widget = mount(hostRef.current, {
            flowId: chatflowId,
            apiHost: baseURL,
            mode: 'page',
            theme: 'auto',
            blocked: access.blocked || undefined,
            overrideConfig: overrideConfigOf(access.chatflow),
            ...(unlockToken ? { unlockToken } : {}),
            onLocked: handleWidgetLocked
        })
        return () => widget.destroy()
    }, [locked, access, chatflowId, unlockToken, handleWidgetLocked])

    if (locked) {
        if (locked.title) document.title = locked.title
        return (
            <ChatbotUnlockCard
                title={locked.title}
                chatflowId={chatflowId}
                unlockFn={(id, password) => chatflowsApi.unlockPublicChatflow(id, password)}
                onUnlocked={handleUnlocked}
            />
        )
    }

    return <div ref={hostRef} style={{ height: '100vh', width: '100%' }} />
}

export default ChatbotFull
