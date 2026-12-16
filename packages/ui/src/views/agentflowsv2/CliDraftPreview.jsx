import PropTypes from 'prop-types'
import ReactFlow, { Background, Controls } from 'reactflow'
import { Alert, Box, Button, Stack, Typography } from '@mui/material'
import { IconArrowLeft, IconRefresh } from '@tabler/icons-react'
import { flowContext } from '@/store/context/ReactFlowContext'

// Stale responses must never decide whether the current route opens the editor.
export const isCliDraftPreview = (id, flow) => Boolean(id) && flow?.id === id && flow.type === 'AGENTFLOW' && flow.cliUnpublished === true

const previewContext = { readOnly: true }

const CliDraftPreview = ({ name, nodes, edges, nodeTypes, onBack, onRefresh }) => (
    <Stack spacing={2} sx={{ height: 'calc(100dvh - var(--studio-header-height, 0px))', p: 2 }}>
        <Stack direction='row' alignItems='center' gap={1} flexWrap='wrap'>
            <Button startIcon={<IconArrowLeft size={18} />} onClick={onBack}>
                Back to Agentflows
            </Button>
            <Typography variant='h3' sx={{ flex: 1, overflowWrap: 'anywhere' }}>
                {name}
            </Typography>
            <Button startIcon={<IconRefresh size={18} />} onClick={onRefresh}>
                Refresh
            </Button>
        </Stack>
        <Alert severity='info'>
            <strong>Private CLI draft · Read only</strong>
            <Typography variant='body2'>
                {nodes.length ? 'Review this draft here.' : 'No draft saved yet. Use the CLI to apply a draft.'} After the first verified
                CLI publish, refresh to edit and chat in Studio.
            </Typography>
        </Alert>
        {nodes.length > 0 && (
            <Box sx={{ flex: 1, minHeight: 0 }}>
                <flowContext.Provider value={previewContext}>
                    <ReactFlow
                        nodes={nodes}
                        edges={edges}
                        nodeTypes={nodeTypes}
                        deleteKeyCode={null}
                        nodesDraggable={false}
                        nodesConnectable={false}
                        elementsSelectable={false}
                        fitView
                        maxZoom={1.25}
                    >
                        <Controls showInteractive={false} />
                        <Background gap={16} />
                    </ReactFlow>
                </flowContext.Provider>
            </Box>
        )}
    </Stack>
)

CliDraftPreview.propTypes = {
    name: PropTypes.string.isRequired,
    nodes: PropTypes.array.isRequired,
    edges: PropTypes.array.isRequired,
    nodeTypes: PropTypes.object.isRequired,
    onBack: PropTypes.func.isRequired,
    onRefresh: PropTypes.func.isRequired
}
export default CliDraftPreview
