import PropTypes from 'prop-types'
import { Link } from 'react-router-dom'
import { Box, ButtonBase, Paper, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { IconArrowUpRight, IconCloudUpload, IconDatabase, IconFingerprint, IconLayoutDashboard, IconTool } from '@tabler/icons-react'
import { accentText, mutedText } from './accent'
import { groupTools } from './toolGroups'

const details = {
    harnesses: 'Connect specialists, models and tools.',
    chatflows: 'Build a conversational assistant.',
    agentflows: 'Orchestrate steps on a visual canvas.',
    etl: 'Load, transform and index documents.',
    tools: 'Define actions for your agents.',
    variables: 'Reuse values across flows.',
    marketplaces: 'Start from a working example.',
    assistants: 'Manage assistants and their instructions.',
    versionHistory: 'Review saved changes to your flows.',
    executions: 'Follow agentflow steps and inspect failures.',
    evaluations: 'Run tests and compare results.',
    datasets: 'Prepare questions and expected answers.',
    evaluators: 'Define how answers are scored.',
    'document-stores': 'Manage indexed documents.',
    evidence: 'Find evidence for a team run',
    dashflows: 'Build dashboards and explore the records behind each chart.',
    'dashflows-sql': 'Test a query and save a reusable dataset.',
    credentials: 'Manage saved service connections.',
    apikey: 'Control programmatic access.',
    users: 'Manage members and invitations.',
    workspaces: 'Organize people and their work.',
    roles: 'Choose what each role can do.',
    authenticationSettings: 'Manage sign-in and single sign-on.',
    serverMetrics: 'Server performance',
    usage: 'Requests, tokens and cost',
    serverSettings: 'Configure this installation',
    serverLogs: 'Inspect recent server events',
    auditLog: 'Review changes and access',
    promote: 'Move flows to another server'
}
const icons = { promote: IconCloudUpload, evidence: IconFingerprint, dashflows: IconLayoutDashboard, 'dashflows-sql': IconDatabase }
export const toolIcon = (tool) => icons[tool.id] || tool.icon || IconTool

export function ToolGrid({ tools, accent }) {
    return (
        <Box sx={{ display: 'grid', gap: 1.25, flex: 1, gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,245px),1fr))' }}>
            {tools.map((tool) => {
                const { id, title, url, isBeta } = tool
                const Icon = toolIcon(tool)
                return (
                    <ButtonBase
                        key={id}
                        component={Link}
                        to={url}
                        aria-label={id === 'dashflows' ? 'Open Dashflows' : title}
                        sx={(theme) => ({
                            display: 'flex',
                            gap: 1.4,
                            justifyContent: 'flex-start',
                            textAlign: 'left',
                            minHeight: 80,
                            p: 1.75,
                            borderRadius: 2,
                            border: 1,
                            borderColor: alpha(theme.palette.text.primary, 0.11),
                            '&:hover, &.Mui-focusVisible': { bgcolor: alpha(accent, 0.065), borderColor: accentText(theme, accent) },
                            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: accentText(theme, accent), outlineOffset: 2 },
                            '& .tool-symbol': {
                                display: 'inline-flex',
                                flexShrink: 0,
                                borderRadius: 1.6,
                                p: 1,
                                bgcolor: alpha(accent, 0.11),
                                color: accentText(theme, accent)
                            }
                        })}
                    >
                        <span className='tool-symbol'>
                            <Icon aria-hidden='true' size={21} />
                        </span>
                        <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                            <Typography component='span' sx={{ fontWeight: 650, display: 'block' }}>
                                {title}
                            </Typography>
                            <Typography component='span' variant='body2' sx={{ color: mutedText, mt: 0.35, display: 'block' }}>
                                {isBeta ? 'Experimental BETA' : details[id]}
                            </Typography>
                        </Box>
                        <IconArrowUpRight aria-hidden='true' size={16} style={{ opacity: 0.65, flexShrink: 0 }} />
                    </ButtonBase>
                )
            })}
        </Box>
    )
}
ToolGrid.propTypes = { tools: PropTypes.array.isRequired, accent: PropTypes.string.isRequired }

export default function WorkspaceTools({ slug, tools, accent }) {
    return groupTools(slug, tools).map(({ title, items }) => (
        <Paper key={title} component='section' variant='outlined' sx={{ p: { xs: 1.75, sm: 2.25 }, borderRadius: 3 }}>
            <Typography component='h2' variant='h4' sx={{ mb: 1.6 }}>
                {title}
            </Typography>
            <ToolGrid tools={items} accent={accent} />
        </Paper>
    ))
}
WorkspaceTools.propTypes = { ...ToolGrid.propTypes, slug: PropTypes.string.isRequired }
