import { cardPosition } from './business'
import { placeWithoutOverlap } from './queryPalette'

// Transient chart choices reserve the same space as the finished cards.
export function occupied(items, slots, page) {
    return [...items, ...slots.filter((slot) => slot.page === page)]
}

export function addPendingSlot(slots, item, items, page, point, uuid = () => crypto.randomUUID()) {
    const size = item.kind === 'table' ? { width: 752, height: 420 } : { width: 360, height: 448 }
    const rectangles = occupied(items, slots, page)
    const position = point ? placeWithoutOverlap(rectangles, point, size) : cardPosition(rectangles, size)
    const slot = {
        id: uuid(),
        page,
        ...position,
        ...size,
        kind: item.kind,
        label: item.label,
        ...(item.view ? { view: item.view } : {}),
        ...(item.hint ? { hint: item.hint } : {}),
        ...(item.question ? { question: item.question } : {})
    }
    return { slots: [...slots, slot], slot }
}

export function removePendingSlot(slots, id) {
    return slots.filter((slot) => slot.id !== id)
}

export function nextSlot(slots, page) {
    return slots.find((slot) => slot.page === page) || null
}
