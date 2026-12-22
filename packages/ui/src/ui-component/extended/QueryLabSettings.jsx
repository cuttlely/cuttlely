import PropTypes from 'prop-types'
import { useMemo, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Alert, Box, Button, FormControlLabel, Switch, TextField, Typography } from '@mui/material'
import queryLabApi from '@/api/queryLab'
import { SET_CHATFLOW } from '@/store/actions'
import { queryLabSettings } from '@/utils/queryLab'

export default function QueryLabSettings({ dialogProps }) {
    const flow = dialogProps?.chatflow
    const initial = useMemo(() => queryLabSettings(flow?.chatbotConfig), [flow?.chatbotConfig])
    const [enabled, setEnabled] = useState(initial?.enabled === true)
    const [provider, setProvider] = useState(initial?.llm?.provider || '')
    const [model, setModel] = useState(initial?.llm?.model || '')
    const [credentialId, setCredentialId] = useState(initial?.llm?.credentialId || '')
    const [temperature, setTemperature] = useState(initial?.llm?.temperature ?? 0)
    const [revision, setRevision] = useState(initial?.revision || null)
    const [updatedDate, setUpdatedDate] = useState(flow?.updatedDate || '')
    const [message, setMessage] = useState('')
    const [busy, setBusy] = useState(false)
    const dispatch = useDispatch()

    const llm = { provider: provider.trim(), model: model.trim(), credentialId: credentialId.trim(), temperature: Number(temperature) }
    const token = {
        expectedConfigRevision: revision,
        expectedChatflowUpdatedDate: updatedDate ? new Date(updatedDate).toISOString() : ''
    }
    const valid = flow?.id && llm.provider && llm.model && llm.credentialId && Number.isFinite(llm.temperature)

    const run = async (testOnly) => {
        if (!valid) return
        setBusy(true)
        setMessage('')
        try {
            const response = testOnly
                ? await queryLabApi.testConfig(flow.id, { llm, ...token })
                : await queryLabApi.saveConfig(flow.id, { action: 'set', enabled, llm, ...token })
            if (testOnly) setMessage('Model test passed.')
            else {
                const config = flow.chatbotConfig ? JSON.parse(flow.chatbotConfig) : {}
                config.queryLab = response.data.settings
                dispatch({
                    type: SET_CHATFLOW,
                    chatflow: { ...flow, chatbotConfig: JSON.stringify(config), updatedDate: response.data.chatflowUpdatedDate }
                })
                setRevision(response.data.settings?.revision || null)
                setUpdatedDate(response.data.chatflowUpdatedDate)
                setMessage('Query Lab settings saved.')
            }
        } catch (error) {
            setMessage(error?.response?.data?.message || error?.message || 'Query Lab settings could not be saved.')
        } finally {
            setBusy(false)
        }
    }

    return (
        <Box sx={{ display: 'grid', gap: 2, maxWidth: 620 }}>
            <FormControlLabel
                control={<Switch checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />}
                label='Enable Query Lab'
            />
            <Typography variant='body2' color='text.secondary'>
                Choose the bounded chat model used by Query Lab. Catalog and mapping tools appear on the Harness canvas.
            </Typography>
            <TextField label='Provider' value={provider} onChange={(event) => setProvider(event.target.value)} size='small' />
            <TextField label='Model' value={model} onChange={(event) => setModel(event.target.value)} size='small' />
            <TextField label='Credential ID' value={credentialId} onChange={(event) => setCredentialId(event.target.value)} size='small' />
            <TextField
                label='Temperature'
                type='number'
                value={temperature}
                onChange={(event) => setTemperature(event.target.value)}
                size='small'
                inputProps={{ min: 0, max: 2, step: 0.1 }}
            />
            {message && <Alert severity={message.includes('passed') || message.includes('saved') ? 'success' : 'error'}>{message}</Alert>}
            <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant='outlined' disabled={!valid || busy} onClick={() => run(true)}>
                    Test model
                </Button>
                <Button variant='contained' disabled={!valid || busy} onClick={() => run(false)}>
                    Save
                </Button>
            </Box>
        </Box>
    )
}

QueryLabSettings.propTypes = { dialogProps: PropTypes.object }
