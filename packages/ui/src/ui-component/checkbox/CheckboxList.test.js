/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { act, Simulate } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import { CheckboxList } from './CheckboxList'

describe('PostgreSQL table picker selections', () => {
    let root
    let container
    let onSelect

    beforeEach(() => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        onSelect = jest.fn()
    })

    afterEach(async () => {
        await act(async () => root.unmount())
        container.remove()
    })

    async function render(value, choices, key = 'picker') {
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(CheckboxList, { key, value, loadOptions: async () => choices, onSelect })
                )
            )
        })
    }

    const checkboxes = () => [...container.querySelectorAll('input[type="checkbox"]')]
    const checkbox = (name) => checkboxes().find((input) => input.getAttribute('aria-label') === name)
    const button = (text) => [...container.querySelectorAll('button')].find((item) => item.textContent === text)

    it('keeps quoted-equivalent selections checked across refresh, save and external value changes', async () => {
        const name = 'external_source__gainsight."user"'
        const old = 'external_source__gainsight.user'
        const choices = [{ name }, { name: 'external_source__gainsight."User"' }]
        await render(
            JSON.stringify([old, '"external_source__gainsight"."user"', ' "external_source__gainsight" . "user" ', 'public.gone']),
            choices
        )
        expect(checkbox(name).checked).toBe(true)
        expect(checkbox(choices[1].name).checked).toBe(false)
        expect(checkbox(old)).toBeUndefined()
        expect(checkboxes()).toHaveLength(3)
        expect(container.textContent).toContain('1 of 2 ticked. 1 saved selection not listed; kept until unticked.')
        expect(container.textContent.match(/Not in this database any more/g)).toHaveLength(1)
        expect(onSelect).not.toHaveBeenCalled()

        await act(async () => checkbox(choices[1].name).click())
        const saved = onSelect.mock.calls.at(-1)[0]
        expect(JSON.parse(saved)).toEqual([name, choices[1].name, 'public.gone'])

        const refreshed = [{ name: '"external_source__gainsight".user' }, choices[1]]
        await render(saved, refreshed, 'refreshed-picker')
        expect(checkbox(refreshed[0].name).checked).toBe(true)
        expect(checkbox(refreshed[1].name).checked).toBe(true)
        expect(checkboxes()).toHaveLength(3)
        expect(onSelect).toHaveBeenCalledTimes(1)

        await render(JSON.stringify(['public.gone']), refreshed, 'refreshed-picker')
        expect(checkbox(refreshed[0].name).checked).toBe(false)
        expect(checkbox(refreshed[1].name).checked).toBe(false)
        expect(checkbox('public.gone').checked).toBe(true)
        expect(onSelect).toHaveBeenCalledTimes(1)
    })

    it('ticks only filtered rows and retains missing restrictions when toggling an equivalent name', async () => {
        const user = 'public."user"'
        const choices = [{ name: user }, ...Array.from({ length: 8 }, (_, i) => ({ name: `public.extra_${i}` }))]
        await render(JSON.stringify(['public.user', 'public.gone']), choices)
        await act(async () => {
            Simulate.change(container.querySelector('input[aria-label="Filter tables and views"]'), { target: { value: 'extra_1' } })
        })
        await act(async () => button('Tick all shown').click())
        expect(JSON.parse(onSelect.mock.calls.at(-1)[0])).toEqual([user, 'public.gone', 'public.extra_1'])
        expect(container.textContent).toContain('2 of 9 ticked. 1 saved selection not listed; kept until unticked.')
        await act(async () => {
            Simulate.change(container.querySelector('input[aria-label="Filter tables and views"]'), { target: { value: '' } })
        })
        await act(async () => checkbox(user).click())
        expect(JSON.parse(onSelect.mock.calls.at(-1)[0])).toEqual(['public.extra_1', 'public.gone'])
        expect(container.textContent).toContain('1 of 9 ticked. 1 saved selection not listed; kept until unticked.')
    })

    it('shows and retains a genuinely missing selection even when discovery is empty', async () => {
        await render('["public.gone"]', [])
        expect(checkbox('public.gone').checked).toBe(true)
        expect(container.textContent).toContain('Not in this database any more. Untick to remove it.')
        expect(container.textContent).toContain('0 of 0 ticked. 1 saved selection not listed; kept until unticked.')
        expect(onSelect).not.toHaveBeenCalled()
        await act(async () => checkbox('public.gone').click())
        expect(onSelect).toHaveBeenLastCalledWith('')
    })

    it('preserves saved selections after a load error without claiming the tables disappeared', async () => {
        await render('["public.gone"]', [{ name: 'error', label: 'Could not list tables' }])
        expect(checkbox('public.gone').checked).toBe(true)
        expect(container.textContent).toContain('Saved selection kept. Retry to check this table or view.')
        expect(container.textContent).not.toContain('Not in this database any more')
        expect(onSelect).not.toHaveBeenCalled()
    })
})
