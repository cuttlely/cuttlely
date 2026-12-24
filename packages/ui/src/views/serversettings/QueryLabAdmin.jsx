import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { Alert, Box, Button, Stack, Typography } from '@mui/material'
import queryLabApi from '@/api/queryLab'
import { QueryLabModelFields } from '@/ui-component/extended/QueryLabSettings'

export default function QueryLabAdmin({ workspaceId }) {
    const [settings, setSettings] = useState(null)
    const [busy, setBusy] = useState('')
    const [notice, setNotice] = useState(null)
    const [open, setOpen] = useState(false)
    const [retry, setRetry] = useState(0)
    useEffect(() => {
        if (!workspaceId) return
        let active = true
        queryLabApi
            .workspaceModel()
            .then(({ data }) => {
                if (data.workspaceId !== workspaceId) throw Error()
                if (active) setSettings(data)
            })
            .catch(() => {
                if (active) setNotice({ severity: 'error', text: 'Could not load Query Lab for this workspace. Refresh and try again.' })
            })
        return () => {
            active = false
        }
    }, [workspaceId, retry])
    const update = async (action, model) => {
        if (busy || settings?.workspaceId !== workspaceId) return
        setBusy(action)
        setNotice(null)
        try {
            if (action === 'test') await queryLabApi.testWorkspaceModel({ workspaceId, model })
            else {
                await queryLabApi.saveWorkspaceModel({ workspaceId, model })
                setSettings({ workspaceId, model })
                setOpen(false)
            }
            setNotice({
                severity: 'success',
                text:
                    action === 'test'
                        ? 'Model test passed. No settings changed.'
                        : model
                        ? 'Workspace assistant saved.'
                        : 'Workspace assistant removed. Catalog browsing remains available.'
            })
        } catch (error) {
            setNotice({
                severity: 'error',
                text: error.response?.data?.message || 'Check your workspace, provider and credential, then retry.'
            })
        } finally {
            setBusy('')
        }
    }
    if (!workspaceId) return null
    return (
        <Stack spacing={1.5} sx={{ p: 2.5 }}>
            <Typography variant='h4'>Query Lab assistant</Typography>
            <Typography variant='body2'>
                Choose one default for this workspace. Harnesses opt in individually. The provider can receive questions and selected schema
                metadata for suggestions. Browsing tables needs no model.
            </Typography>
            {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
            {!settings && notice && (
                <Button
                    onClick={() => {
                        setNotice(null)
                        setRetry(retry + 1)
                    }}
                >
                    Retry
                </Button>
            )}
            {settings && (
                <>
                    <Box>
                        <strong>{settings.model ? settings.model.provider + ' · ' + settings.model.model : 'No workspace model'}</strong>
                        <Button
                            sx={{ ml: 1 }}
                            disabled={!!busy}
                            aria-expanded={open}
                            onClick={() => {
                                setOpen(!open)
                                setNotice(null)
                            }}
                        >
                            {open ? 'Cancel' : settings.model ? 'Change model' : 'Set up model'}
                        </Button>
                    </Box>
                    {open && (
                        <>
                            <QueryLabModelFields
                                saved={{ llm: settings.model }}
                                ready
                                busy={busy}
                                onTest={(model) => update('test', model)}
                                onSave={(model) => update('set', model)}
                                saveLabel='Save workspace model'
                            />
                            {settings.model && (
                                <details>
                                    <summary>Remove the workspace default</summary>
                                    <Typography>
                                        Harnesses using this default will lose AI suggestions until you set a replacement. Other harness
                                        models stay unchanged.
                                    </Typography>
                                    <Button color='error' disabled={!!busy} onClick={() => update('clear', null)}>
                                        Remove workspace model
                                    </Button>
                                </details>
                            )}
                        </>
                    )}
                </>
            )}
        </Stack>
    )
}
QueryLabAdmin.propTypes = { workspaceId: PropTypes.string }
