/** Both timestamp columns come from the admitted persisted canvas, including after a queue serialization. */
export function publishedCanvasRevision(flow: { createdDate?: Date | string; updatedDate?: Date | string }) {
    if (!flow.createdDate || !flow.updatedDate) return undefined
    const created = new Date(flow.createdDate).getTime()
    const updated = new Date(flow.updatedDate).getTime()
    return Number.isFinite(created) && Number.isFinite(updated) ? `${created}/${updated}` : undefined
}
