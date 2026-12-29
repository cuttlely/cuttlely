import PropTypes from 'prop-types'
import { useRef, useState } from 'react'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import { IconCopy } from '@tabler/icons-react'
import { t } from '@/i18n'

import { setupCodeHelp } from './model'

/** Setup log commands rendered as code. */
const SetupCodeHelp = ({ serviceName }) => {
    const help = setupCodeHelp(serviceName)
    const codeNodes = useRef({})
    const [status, setStatus] = useState('')
    const copy = async ({ id, code }) => {
        try {
            await navigator.clipboard.writeText(code)
            setStatus(t('setup.code.help.copied'))
        } catch {
            window.getSelection()?.selectAllChildren(codeNodes.current[id])
            setStatus(t('setup.code.help.copyFailed'))
        }
    }
    return (
        <Stack spacing={2} sx={{ mt: 0.75, minWidth: 0, maxWidth: '100%' }} data-testid='setup-code-help'>
            <Typography color='text.secondary'>{help.intro}</Typography>
            {help.methods.map((method) => (
                <Box key={method.id} component='section' data-testid={`setup-help-${method.id}`} sx={{ minWidth: 0 }}>
                    <Typography component='h3' variant='h5'>
                        {method.title}
                    </Typography>
                    <Typography color='text.secondary' sx={{ mt: 0.5 }}>
                        {method.note}
                    </Typography>
                    <Stack direction='row' sx={{ alignItems: 'flex-start', gap: 0.5, mt: 1, minWidth: 0 }}>
                        <Box
                            component='pre'
                            sx={{
                                m: 0,
                                p: 1.25,
                                minWidth: 0,
                                flex: 1,
                                bgcolor: 'action.hover',
                                border: 1,
                                borderColor: 'divider',
                                color: 'text.primary',
                                overflowX: 'auto',
                                whiteSpace: 'pre-wrap',
                                overflowWrap: 'anywhere',
                                borderRadius: 1
                            }}
                        >
                            <code
                                ref={(node) => {
                                    codeNodes.current[method.id] = node
                                }}
                                data-testid={`setup-command-${method.id}`}
                            >
                                {method.code}
                            </code>
                        </Box>
                        <IconButton
                            data-testid={`setup-copy-${method.id}`}
                            aria-label={method.id === 'render' ? 'Copy search text' : `Copy ${method.title} command`}
                            onClick={() => copy(method)}
                        >
                            <IconCopy size={20} />
                        </IconButton>
                    </Stack>
                </Box>
            ))}
            <Typography role='status' aria-live='polite' color='text.secondary'>
                {status}
            </Typography>
        </Stack>
    )
}

SetupCodeHelp.propTypes = { serviceName: PropTypes.string }

export default SetupCodeHelp
