import { useCallback, useEffect } from 'react'
import { useNodesState } from 'reactflow'
import { isPendingDrop, placeMeasuredDrops } from '@/utils/canvasStarter'

const MEASUREMENT_TIMEOUT_MS = 250

export default function useCanvasDropPlacement() {
    const [nodes, setNodes, onNodesChange] = useNodesState()
    const hasPendingDrop = nodes?.some(isPendingDrop)

    useEffect(() => {
        if (!hasPendingDrop) return undefined
        // Give React Flow time to measure. If it never reports dimensions, estimates make the cards visible.
        const timeout = setTimeout(
            () => setNodes((current) => placeMeasuredDrops(current, { estimateMissing: true })),
            MEASUREMENT_TIMEOUT_MS
        )
        return () => clearTimeout(timeout)
    }, [hasPendingDrop, setNodes])

    const applyNodesChange = useCallback(
        (changes) => {
            onNodesChange(changes)
            if (changes.some((change) => change.type === 'dimensions')) setNodes((current) => placeMeasuredDrops(current))
        },
        [onNodesChange, setNodes]
    )

    return [nodes, setNodes, applyNodesChange]
}
