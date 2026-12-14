import { areas, settings } from './navigation'
import { groupTools } from './toolGroups'

test.each([...areas, { slug: 'settings', tools: settings }])('groups only authorized $slug tools, once each', ({ slug, tools }) => {
    for (const visible of [[], tools, tools.slice(-1)]) {
        const sections = groupTools(slug, visible)
        expect(sections.every((group) => group.items.length)).toBe(true)
        expect(sections.flatMap((group) => group.items.map((tool) => tool.id)).sort()).toEqual(visible.map((tool) => tool.id).sort())
    }
})
