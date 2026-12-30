import { useEffect, useState, useCallback, useRef, useContext, useMemo } from 'react'
import ReactFlow, { Controls, Background, useNodesState, useEdgesState } from 'reactflow'
import 'reactflow/dist/style.css'
import '@/views/canvas/index.css'

import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'

// material-ui
import { Toolbar, Box, AppBar, Alert, Button } from '@mui/material'
import { useTheme } from '@mui/material/styles'

// project imports
import AgentFlowNode from './AgentFlowNode'
import AgentFlowEdge from './AgentFlowEdge'
import IterationNode from './IterationNode'
import MarketplaceCanvasHeader from '@/views/marketplaces/MarketplaceCanvasHeader'
import StickyNote from './StickyNote'
import EditNodeDialog from '@/views/agentflowsv2/EditNodeDialog'
import { flowContext } from '@/store/context/ReactFlowContext'
import { loadTemplate, templatePreviewProps } from '@/views/marketplaces/templatePreview'

import marketplacesApi from '@/api/marketplaces'
import credentialsApi from '@/api/credentials'
import { useAuth } from '@/hooks/useAuth'
import { templateForUse } from '@/utils/yourKey'
import { enqueueSnackbar as enqueueSnackbarAction } from '@/store/actions'
import nodesApi from '@/api/nodes'

// icons
import { IconMagnetFilled, IconMagnetOff, IconArtboard, IconArtboardOff } from '@tabler/icons-react'

const nodeTypes = { agentFlow: AgentFlowNode, stickyNote: StickyNote, iteration: IterationNode }
const edgeTypes = { agentFlow: AgentFlowEdge }

// ==============================|| CANVAS ||============================== //

const MarketplaceCanvasV2 = () => {
    const theme = useTheme()
    const navigate = useNavigate()
    const dispatch = useDispatch()
    const customization = useSelector((state) => state.customization)

    const { state } = useLocation()
    const { id } = useParams()
    const [query] = useSearchParams()
    const [template, setTemplate] = useState(state?.flowData ? state : undefined)
    const { hasPermission } = useAuth()
    const flowData = template?.flowData
    const name = template?.name || template?.templateName
    const type = template?.type
    const addressType = query.get('type')
    const addressName = query.get('name')

    useEffect(() => {
        let active = true
        setTemplate(state?.flowData ? state : undefined)
        loadTemplate({ id, type: addressType, name: addressName }, state, marketplacesApi, hasPermission).then((loaded) => {
            if (active) setTemplate(loaded)
        })
        return () => {
            active = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, addressType, addressName, state])

    // ==============================|| ReactFlow ||============================== //

    const [nodes, setNodes, onNodesChange] = useNodesState()
    const [edges, setEdges, onEdgesChange] = useEdgesState()
    const [editNodeDialogOpen, setEditNodeDialogOpen] = useState(false)
    const [editNodeDialogProps, setEditNodeDialogProps] = useState({})
    const [isSnappingEnabled, setIsSnappingEnabled] = useState(false)
    const [isBackgroundEnabled, setIsBackgroundEnabled] = useState(true)

    const reactFlowWrapper = useRef(null)
    const parentFlow = useContext(flowContext)
    const { setReactFlowInstance } = parentFlow
    const readOnlyFlow = useMemo(() => ({ ...parentFlow, readOnly: true, deleteNode: () => {}, duplicateNode: () => {} }), [parentFlow])

    // ==============================|| useEffect ||============================== //

    useEffect(() => {
        if (flowData) {
            const initialFlow = JSON.parse(flowData)
            setNodes(initialFlow.nodes || [])
            setEdges(initialFlow.edges || [])
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [flowData])

    const onUseTemplate = async (flow, type) => {
        let note = ''
        try {
            const models = await nodesApi.getNodesByCategory('Chat Models')
            // Without the credential list the copy still moves models the provider no longer lists to current ones.
            const keys = await credentialsApi.getAllCredentials().catch(() => ({ data: [] }))
            const adapted = templateForUse(flow, type, models.data || [], keys.data || [])
            flow = adapted.flow
            note = adapted.note
        } catch {
            // Keep the shipped copy when model or credential access is unavailable.
        }
        if (note) dispatch(enqueueSnackbarAction({ message: note, options: { key: Date.now() + Math.random(), variant: 'info' } }))
        navigate('/v2/agentcanvas', { state: { templateFlowData: JSON.stringify(flow) } })
    }

    // eslint-disable-next-line
    const onNodeDoubleClick = useCallback((event, node) => {
        if (!node || !node.data) return
        if (node.data.name === 'stickyNoteAgentflow') {
            // dont show dialog
        } else {
            const dialogProps = {
                data: node.data,
                inputParams: node.data.inputParams.filter((inputParam) => !inputParam.hidden),
                disabled: true
            }

            setEditNodeDialogProps(dialogProps)
            setEditNodeDialogOpen(true)
        }
    })

    if (template === undefined)
        return (
            <Box role='status' sx={{ p: 3 }}>
                Loading template…
            </Box>
        )
    if (template === null)
        return (
            <Alert severity='warning' data-testid='template-missing' sx={{ m: 3 }}>
                This template could not be found. It may have been removed, or the link is incomplete.
                <Button component={Link} to='/marketplaces'>
                    Browse templates
                </Button>
            </Alert>
        )

    return (
        <>
            <Box>
                <AppBar
                    enableColorOnDark
                    position='fixed'
                    color='inherit'
                    elevation={1}
                    sx={{
                        bgcolor: theme.palette.background.default
                    }}
                >
                    <Toolbar>
                        <MarketplaceCanvasHeader
                            flowName={name}
                            flowData={JSON.parse(flowData)}
                            templateType={type || 'AgentflowV2'}
                            onChatflowCopy={(flow) => onUseTemplate(flow, type || 'AgentflowV2')}
                        />
                    </Toolbar>
                </AppBar>
                <Box sx={{ pt: '70px', height: '100vh', width: '100%' }}>
                    <flowContext.Provider value={readOnlyFlow}>
                        <div className='reactflow-parent-wrapper'>
                            <div className='reactflow-wrapper' ref={reactFlowWrapper}>
                                <ReactFlow
                                    nodes={nodes}
                                    edges={edges}
                                    onNodesChange={onNodesChange}
                                    onEdgesChange={onEdgesChange}
                                    onNodeDoubleClick={onNodeDoubleClick}
                                    onInit={setReactFlowInstance}
                                    {...templatePreviewProps}
                                    nodeTypes={nodeTypes}
                                    edgeTypes={edgeTypes}
                                    fitView
                                    minZoom={0.1}
                                    snapGrid={[25, 25]}
                                    snapToGrid={isSnappingEnabled}
                                >
                                    <Controls
                                        className={customization.isDarkMode ? 'dark-mode-controls' : ''}
                                        style={{
                                            display: 'flex',
                                            flexDirection: 'row',
                                            left: '50%',
                                            transform: 'translate(-50%, -50%)'
                                        }}
                                    >
                                        <button
                                            className='react-flow__controls-button react-flow__controls-interactive'
                                            onClick={() => {
                                                setIsSnappingEnabled(!isSnappingEnabled)
                                            }}
                                            title='toggle snapping'
                                            aria-label='toggle snapping'
                                        >
                                            {isSnappingEnabled ? <IconMagnetFilled /> : <IconMagnetOff />}
                                        </button>
                                        <button
                                            className='react-flow__controls-button react-flow__controls-interactive'
                                            onClick={() => {
                                                setIsBackgroundEnabled(!isBackgroundEnabled)
                                            }}
                                            title='toggle background'
                                            aria-label='toggle background'
                                        >
                                            {isBackgroundEnabled ? <IconArtboard /> : <IconArtboardOff />}
                                        </button>
                                    </Controls>
                                    {isBackgroundEnabled && <Background color='#aaa' gap={16} />}
                                    <EditNodeDialog
                                        show={editNodeDialogOpen}
                                        dialogProps={editNodeDialogProps}
                                        onCancel={() => setEditNodeDialogOpen(false)}
                                    />
                                </ReactFlow>
                            </div>
                        </div>
                    </flowContext.Provider>
                </Box>
            </Box>
        </>
    )
}

export default MarketplaceCanvasV2
