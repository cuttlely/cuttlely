/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
const mockCanWrite = { value: true }

jest.mock('@/api/harnesses', () => ({
    __esModule: true,
    default: {
        getHarness: jest.fn(),
        getSchedule: jest.fn(),
        saveSchedule: jest.fn(),
        pauseSchedule: jest.fn(),
        resumeSchedule: jest.fn(),
        deleteSchedule: jest.fn()
    }
}))
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        hasPermission: (permissionId) => {
            if (!mockCanWrite.value && String(permissionId).includes('chatflows:create')) return false
            return true
        },
        hasDisplay: () => true
    })
}))
jest.mock('@/hooks/useConfirm', () => ({
    __esModule: true,
    default: () => ({ confirm: jest.fn() })
}))
jest.mock('@/ui-component/dialog/ConfirmDialog', () => ({ __esModule: true, default: () => null }))

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import harnessesApi from '@/api/harnesses'
import HarnessScheduleDialog, { HARNESS_SCHEDULE_LIVE_NOTE, HARNESS_SCHEDULE_PUBLISH_FIRST } from './HarnessScheduleDialog'

const theme = createTheme()

const renderDialog = async (props) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
        root.render(createElement(ThemeProvider, { theme }, createElement(HarnessScheduleDialog, props)))
    })
    await act(async () => {
        await Promise.resolve()
    })
    return { root }
}

describe('HarnessScheduleDialog', () => {
    beforeEach(() => {
        mockCanWrite.value = true
        jest.clearAllMocks()
        harnessesApi.getHarness.mockResolvedValue({ data: { name: 'bakery-team' } })
        harnessesApi.getSchedule.mockResolvedValue({ data: { schedule: null } })
    })

    afterEach(() => {
        document.body.innerHTML = ''
    })

    test('a published harness loads the existing schedule controls with the saved name', async () => {
        const onClose = jest.fn()
        const view = await renderDialog({ open: true, name: 'bakery-team', onClose })
        expect(harnessesApi.getHarness).toHaveBeenCalledWith('bakery-team')
        expect(harnessesApi.getSchedule).toHaveBeenCalledWith('bakery-team')
        expect(document.body.textContent).toContain('Schedule')
        expect(document.body.textContent).toContain(HARNESS_SCHEDULE_LIVE_NOTE)
        expect(document.body.textContent).toContain('Add schedule')
        expect(document.body.textContent).not.toContain(HARNESS_SCHEDULE_PUBLISH_FIRST)
        const close = [...document.body.querySelectorAll('button')].find((button) => button.textContent === 'Close')
        await act(async () => close.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        expect(onClose).toHaveBeenCalled()
        expect(harnessesApi.saveSchedule).not.toHaveBeenCalled()
        act(() => view.root.unmount())
    })

    test('a draft-only harness asks to publish first and does not load the schedule form', async () => {
        harnessesApi.getHarness.mockRejectedValue({ response: { status: 404, data: { message: 'Harness bakery-team was not found.' } } })
        const view = await renderDialog({ open: true, name: 'bakery-team', onClose: jest.fn() })
        expect(harnessesApi.getHarness).toHaveBeenCalledWith('bakery-team')
        expect(harnessesApi.getSchedule).not.toHaveBeenCalled()
        expect(document.body.textContent).toContain(HARNESS_SCHEDULE_PUBLISH_FIRST)
        expect(document.body.textContent).not.toContain('Add schedule')
        expect(document.body.textContent).not.toContain('Could not load the schedule.')
        act(() => view.root.unmount())
    })

    test('a reader can open the dialog and cannot change the schedule', async () => {
        mockCanWrite.value = false
        const view = await renderDialog({ open: true, name: 'bakery-team', onClose: jest.fn() })
        expect(document.body.textContent).toContain('Cron (minute hour day month weekday)')
        expect(document.body.textContent).not.toContain('Add schedule')
        const cron = document.body.querySelector('input')
        expect(cron.disabled).toBe(true)
        act(() => view.root.unmount())
    })
})
