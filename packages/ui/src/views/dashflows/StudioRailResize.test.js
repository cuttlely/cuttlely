/** @jest-environment jsdom */
import { render, screen, fireEvent, createEvent } from '@testing-library/react'
import StudioRailResize from './StudioRailResize'

describe('StudioRailResize', () => {
    beforeAll(() => {
        if (typeof window.PointerEvent === 'undefined') {
            window.PointerEvent = window.MouseEvent
        }
    })
    it('supports pointer drag with commit on release, keyboard steps, Home, double-click, and aria attributes', () => {
        const onPreview = jest.fn()
        const onCommit = jest.fn()
        const onReset = jest.fn()
        const onDragStateChange = jest.fn()

        render(
            <StudioRailResize
                width={260}
                min={240}
                max={640}
                onPreview={onPreview}
                onCommit={onCommit}
                onReset={onReset}
                onDragStateChange={onDragStateChange}
            />
        )

        const handle = screen.getByTestId('vs-rail-resize')
        expect(handle.getAttribute('role')).toBe('separator')
        expect(handle.getAttribute('aria-orientation')).toBe('vertical')
        expect(handle.getAttribute('aria-valuemin')).toBe('240')
        expect(handle.getAttribute('aria-valuemax')).toBe('640')
        expect(handle.getAttribute('aria-valuenow')).toBe('260')

        // Pointer drag +80px
        fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 260 })
        expect(onDragStateChange).toHaveBeenCalledWith(true)
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: 340 })
        expect(onPreview).toHaveBeenCalledWith(340)
        fireEvent.pointerUp(handle, { pointerId: 1, clientX: 340 })
        expect(onCommit).toHaveBeenCalledWith(340)
        expect(onDragStateChange).toHaveBeenCalledWith(false)

        // ArrowRight (+16), ArrowLeft (-16), Shift+ArrowRight (+64), Home (reset)
        fireEvent.keyDown(handle, { key: 'ArrowRight' })
        expect(onCommit).toHaveBeenLastCalledWith(276)

        fireEvent.keyDown(handle, { key: 'ArrowLeft' })
        expect(onCommit).toHaveBeenLastCalledWith(244)

        fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
        expect(onCommit).toHaveBeenLastCalledWith(324)

        fireEvent.keyDown(handle, { key: 'Home' })
        expect(onReset).toHaveBeenCalledTimes(1)

        fireEvent.doubleClick(handle)
        expect(onReset).toHaveBeenCalledTimes(2)
    })

    it('restores starting width on Escape during a drag', () => {
        const onPreview = jest.fn()
        const onCommit = jest.fn()
        const onDragStateChange = jest.fn()

        render(
            <StudioRailResize
                width={300}
                min={240}
                max={640}
                onPreview={onPreview}
                onCommit={onCommit}
                onDragStateChange={onDragStateChange}
            />
        )

        const handle = screen.getByTestId('vs-rail-resize')
        fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 300 })
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: 420 })
        fireEvent.keyDown(window, { key: 'Escape' })

        expect(onPreview).toHaveBeenLastCalledWith(300)
        expect(onCommit).not.toHaveBeenCalled()
        expect(onDragStateChange).toHaveBeenLastCalledWith(false)
    })
    it('stops handled resize keys from propagating so window shortcuts never nudge selected cards', () => {
        const onCommit = jest.fn()
        const onReset = jest.fn()
        render(<StudioRailResize width={260} min={240} max={640} onCommit={onCommit} onReset={onReset} />)
        const handle = screen.getByTestId('vs-rail-resize')

        for (const key of ['ArrowRight', 'ArrowLeft', 'Home']) {
            const event = createEvent.keyDown(handle, { key })
            const stopSpy = jest.spyOn(event, 'stopPropagation')
            fireEvent(handle, event)
            expect(event.defaultPrevented).toBe(true)
            expect(stopSpy).toHaveBeenCalled()
        }
        expect(onCommit.mock.calls.map((c) => c[0])).toEqual([276, 244])
        expect(onReset).toHaveBeenCalledTimes(1)
    })

    it('keeps the VisualStudio window keydown handler from nudging cards for handled or separator keys', () => {
        const src = require('fs').readFileSync(require('path').join(__dirname, 'VisualStudio.jsx'), 'utf8')
        expect(src).toContain('if (e.defaultPrevented) return')
        expect(src).toContain('e.target.closest(\'.vs-rail-resize,[role="separator"]\')')
    })
})
