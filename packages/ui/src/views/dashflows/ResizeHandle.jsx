import { useRef } from 'react'
import PropTypes from 'prop-types'

const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)))
export function cardDimensions(width, height) {
    return { width: clamp(width, 280, 1200), height: clamp(height, 200, 960) }
}
function bounds(button) {
    const element = button.parentElement.querySelector('.df-card')
    const { width } = element.getBoundingClientRect()
    return { width: element.offsetWidth, height: element.offsetHeight, scale: width / element.offsetWidth || 1 }
}

export default function ResizeHandle({ title, preview, commit }) {
    const drag = useRef(null)
    const start = (event) => {
        if (event.button !== 0 || drag.current) return
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { ...bounds(event.currentTarget), id: event.pointerId, x: event.clientX, y: event.clientY }
    }
    const move = (event) => {
        const origin = drag.current
        if (!origin || origin.id !== event.pointerId) return
        const size = cardDimensions(
            origin.width + (event.clientX - origin.x) / origin.scale,
            origin.height + (event.clientY - origin.y) / origin.scale
        )
        origin.pending = size.width === origin.width && size.height === origin.height ? null : size
        preview(origin.pending)
    }
    const end = (event, apply) => {
        if (!drag.current || (event.pointerId !== undefined && drag.current.id !== event.pointerId)) return
        const { pending, id } = drag.current
        drag.current = null
        if (event.currentTarget.hasPointerCapture(id)) event.currentTarget.releasePointerCapture(id)
        preview(null)
        if (apply && pending) commit(pending)
    }
    const keyboard = (event) => {
        const { key } = event
        if (key === 'Escape') return end(event, false)
        if (drag.current || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home'].includes(key)) return
        event.stopPropagation()
        event.preventDefault()
        if (key === 'Home') return commit(null)
        const { width, height } = bounds(event.currentTarget)
        const step = event.shiftKey ? 40 : 8
        const size = cardDimensions(
            width + (key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0),
            height + (key === 'ArrowDown' ? step : key === 'ArrowUp' ? -step : 0)
        )
        if (size.width !== width || size.height !== height) commit(size)
    }
    return (
        <button
            type='button'
            className='df-resize nodrag nopan'
            aria-label={'Resize ' + title}
            title='Drag to resize · Arrow keys adjust by 8px · Shift for 40px · Home or double-click to reset'
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={(e) => end(e, true)}
            onLostPointerCapture={(e) => end(e, false)}
            onPointerCancel={(e) => end(e, false)}
            onKeyDown={keyboard}
            onDoubleClick={(e) => {
                e.stopPropagation()
                commit(null)
            }}
        >
            <svg width='18' height='18' viewBox='0 0 18 18' aria-hidden='true'>
                <path d='M4 14 14 4 M10 14 14 10' stroke='currentColor' strokeWidth='2' strokeLinecap='round' />
            </svg>
        </button>
    )
}
ResizeHandle.propTypes = { title: PropTypes.string.isRequired, preview: PropTypes.func.isRequired, commit: PropTypes.func.isRequired }
