import { useEffect, useRef } from 'react'
import PropTypes from 'prop-types'

const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)))

export default function StudioRailResize({ width, min, max, onPreview, onCommit, onReset, onDragStateChange }) {
    const dragRef = useRef(null)
    const handleRef = useRef(null)

    useEffect(() => {
        const onKeyDown = (e) => {
            if (e.key === 'Escape' && dragRef.current) {
                const startWidth = dragRef.current.startWidth
                const pointerId = dragRef.current.pointerId
                dragRef.current = null
                try {
                    handleRef.current?.releasePointerCapture?.(pointerId)
                } catch {
                    /* Ignore if capture already released. */
                }
                onPreview?.(startWidth)
                onDragStateChange?.(false)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [onPreview, onDragStateChange])

    const handlePointerDown = (e) => {
        if (e.button !== undefined && e.button !== 0) return
        e.preventDefault()
        dragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startWidth: width,
            currentWidth: width
        }
        try {
            e.currentTarget.setPointerCapture?.(e.pointerId)
        } catch {
            /* Ignore when pointer capture is unavailable (e.g. jsdom). */
        }
        onDragStateChange?.(true)
    }

    const handlePointerMove = (e) => {
        if (!dragRef.current) return
        const next = clamp(dragRef.current.startWidth + (e.clientX - dragRef.current.startX), min, max)
        dragRef.current.currentWidth = next
        onPreview?.(next)
    }

    const finishDrag = (e, commit) => {
        if (!dragRef.current) return
        const { pointerId, startWidth, currentWidth } = dragRef.current
        dragRef.current = null
        try {
            e.currentTarget.releasePointerCapture?.(pointerId)
        } catch {
            /* Ignore if capture already released. */
        }
        onDragStateChange?.(false)
        if (commit) {
            onCommit?.(currentWidth)
        } else {
            onPreview?.(startWidth)
        }
    }

    const handleKeyDown = (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            e.stopPropagation()
            const step = e.shiftKey ? 64 : 16
            const delta = e.key === 'ArrowRight' ? step : -step
            const next = clamp(width + delta, min, max)
            onCommit?.(next)
        } else if (e.key === 'Home') {
            e.preventDefault()
            e.stopPropagation()
            onReset?.()
        }
    }

    return (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
            ref={handleRef}
            role='separator'
            aria-orientation='vertical'
            aria-label='Resize components panel'
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={width}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className='vs-rail-resize'
            data-testid='vs-rail-resize'
            title='Drag to resize · Arrow keys adjust · Home or double-click to reset'
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => finishDrag(e, true)}
            onPointerCancel={(e) => finishDrag(e, false)}
            onKeyDown={handleKeyDown}
            onDoubleClick={() => onReset?.()}
        />
    )
}

StudioRailResize.propTypes = {
    width: PropTypes.number.isRequired,
    min: PropTypes.number.isRequired,
    max: PropTypes.number.isRequired,
    onPreview: PropTypes.func,
    onCommit: PropTypes.func,
    onReset: PropTypes.func,
    onDragStateChange: PropTypes.func
}
