import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import isEqual from 'lodash/isEqual'
import { advancedOpen, exactParamsFromJson } from './paramControls'

function sameParams(text, params) {
    try {
        return isEqual(exactParamsFromJson(text), params || {})
    } catch {
        return false
    }
}

export default function AdvancedCardData({ card, specs = [], onChange, onInvalid, children, expand = false }) {
    const [text, setText] = useState(() => JSON.stringify(card.params || {}, null, 2))
    const [error, setError] = useState('')
    const [open, setOpen] = useState(() => expand || advancedOpen(card, specs))
    const textRef = useRef(text)
    textRef.current = text
    useEffect(() => {
        // Keep the typed layout and caret when the text already means the same parameters.
        if (sameParams(textRef.current, card.params)) return
        setText(JSON.stringify(card.params || {}, null, 2))
        setError('')
    }, [card.params])
    useEffect(() => {
        if (expand || advancedOpen(card, specs)) setOpen(true)
    }, [card, specs, expand])
    return (
        <details className='df-advanced' open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary>Advanced</summary>
            <label>
                Exact parameters (JSON)
                <textarea
                    value={text}
                    onChange={(e) => {
                        setText(e.target.value)
                        try {
                            const params = exactParamsFromJson(e.target.value)
                            setError('')
                            onInvalid?.('')
                            onChange({ params })
                        } catch (e) {
                            setError(e.message)
                            onInvalid?.(e.message)
                        }
                    }}
                />
            </label>
            {error && <span role='alert'>{error}</span>}
            <label>
                Complete aggregate flag path
                <input value={card.completePath || ''} onChange={(e) => onChange({ completePath: e.target.value || undefined })} />
            </label>
            <label>
                Nested row array path
                <input value={card.rowsPath || ''} onChange={(e) => onChange({ rowsPath: e.target.value || undefined })} />
            </label>
            {children}
        </details>
    )
}
AdvancedCardData.propTypes = {
    card: PropTypes.object.isRequired,
    specs: PropTypes.array,
    onChange: PropTypes.func.isRequired,
    onInvalid: PropTypes.func,
    children: PropTypes.node,
    expand: PropTypes.bool
}
