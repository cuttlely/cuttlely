import PropTypes from 'prop-types'
import { useEffect, useState } from 'react'
import { Alert, Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material'

export const projectCreator = (policy) => {
    const scope = policy.scopes.find((op) => op.startsWith('project:create:'))
    if (
        !scope ||
        policy.allResources ||
        policy.scopes.length !== 4 ||
        !['project:read', 'project:write', 'project:check'].every((op) => policy.scopes.includes(op))
    )
        return null
    return scope.slice('project:create:'.length)
}
export const creatorScopes = ['flow:create', 'api:read', 'draft:write', 'draft:check']
export const creatorPolicy = (policy) =>
    !policy.allResources && policy.scopes.length === creatorScopes.length && creatorScopes.every((scope) => policy.scopes.includes(scope))

export const newAccessPolicy = () => ({
    version: 1,
    environment: 'live',
    service: '',
    allResources: false,
    scopes: [],
    rpm: 60,
    daily: 0,
    monthly: 0,
    origins: [],
    allowNoOrigin: true,
    ips: []
})

export default function AccessPolicyEditor({
    policy,
    setPolicy,
    resources,
    setResources,
    options,
    expiresAt,
    setExpiresAt,
    confirmed,
    setConfirmed
}) {
    const [durationChoice, setDurationChoice] = useState({ value: 'none', expiresAt: null })
    useEffect(() => {
        setDurationChoice((current) => {
            if (current.expiresAt === expiresAt) return current
            // Recognize the initial expiry set by the dialog without letting later renders change a chosen preset.
            const days = [30, 90].find((days) => Math.abs(Date.parse(expiresAt) - Date.now() - days * 86400000) < 1000)
            return { value: !expiresAt ? 'none' : days ? String(days) : 'custom', expiresAt }
        })
    }, [expiresAt])
    const project = policy.scopes.some((scope) => scope.startsWith('project:'))
    const createKind = projectCreator(policy)
    const creating = policy.scopes.find((scope) => scope.startsWith('project:create:'))
    const choices = [...(options.resources || []), ...(options.harnessReferences || [])]
    const types = project ? ['CHATFLOW', 'HARNESS', 'DASHFLOW', 'HARNESS_REF'] : ['CHATFLOW', 'AGENTFLOW', 'HARNESS', 'DASHFLOW']
    if (!project && resources.some((r) => r.resourceType === 'HARNESS_REF')) types.push('HARNESS_REF')
    const update = (name, value) => setPolicy((current) => ({ ...current, [name]: value }))
    const toggleScope = (scope) =>
        update('scopes', policy.scopes.includes(scope) ? policy.scopes.filter((s) => s !== scope) : [...policy.scopes, scope])
    // While Dash Flows storage is mid-move its dashboards are not listed; their grants are kept, not unavailable.
    const unavailable = resources.filter(
        (grant) =>
            !(options.dashFlowsMidMove && grant.resourceType === 'DASHFLOW') &&
            !choices.some((r) => r.resourceType === grant.resourceType && r.resourceId === grant.resourceId)
    )
    return (
        <Stack spacing={2} sx={{ mt: 2 }}>
            {options.rollout && options.rollout !== 'on' && (
                <Alert severity='warning'>
                    Access key policy changes are unavailable while INBOUND_ACCESS_V2 is {options.rollout}. Review migration diagnostics and
                    enable the rollout before creating, rotating, or editing policies. Revocation stays available.
                </Alert>
            )}
            <Alert severity='info'>
                Access keys authorize inbound API and app requests. Provider credentials are outbound model and tool secrets, managed in
                Credentials. Keep access keys on your server. Public share and embed links have separate access settings.
            </Alert>
            {policy.legacy && (
                <Alert severity='warning'>
                    This key uses legacy compatibility. Saving an edited policy replaces compatibility with the explicit operations and
                    resources below. The existing secret continues to work until expiry, rotation grace, or revocation.
                </Alert>
            )}
            <TextField
                label='Service or application'
                value={policy.service}
                onChange={(e) => update('service', e.target.value)}
                inputProps={{ maxLength: 100 }}
            />
            <TextField
                select
                label='Environment label'
                InputLabelProps={{ shrink: true }}
                value={policy.environment}
                onChange={(e) => update('environment', e.target.value)}
                helperText='Live/test is a label, not a separate workspace.'
            >
                <MenuItem value='live'>Live</MenuItem>
                <MenuItem value='test'>Test</MenuItem>
            </TextField>
            <TextField
                select
                label='Duration preset'
                InputLabelProps={{ shrink: true }}
                value={durationChoice.value}
                onChange={(e) => {
                    const value = e.target.value
                    const expiry = value === 'none' ? null : new Date(Date.now() + Number(value) * 86400000).toISOString()
                    setDurationChoice({ value, expiresAt: expiry })
                    setExpiresAt(expiry)
                }}
            >
                <MenuItem value='30'>30 days</MenuItem>
                <MenuItem value='90'>90 days</MenuItem>
                <MenuItem value='none'>No expiry</MenuItem>
                <MenuItem value='custom' disabled>
                    Custom
                </MenuItem>
            </TextField>
            <TextField
                label='Expires at (UTC)'
                value={expiresAt ?? ''}
                placeholder='No expiry'
                onChange={(e) => setExpiresAt(e.target.value || null)}
                helperText='Absolute UTC timestamp, for example 2027-02-01T00:00:00.000Z. No sliding renewal.'
            />
            <Stack direction='row' spacing={1}>
                {['rpm', 'daily', 'monthly'].map((field) => (
                    <TextField
                        key={field}
                        type='number'
                        label={{ rpm: 'Requests per minute', daily: 'Daily UTC quota', monthly: 'Monthly UTC quota' }[field]}
                        value={policy[field]}
                        inputProps={{ min: 0, max: 1000000000 }}
                        onChange={(e) => update(field, Number(e.target.value))}
                        helperText='0 = unlimited'
                    />
                ))}
            </Stack>
            <Typography variant='h5'>API operations</Typography>
            <Typography variant='body2'>
                Operations and workspace permissions must both allow a request. Management operations never grant prediction or Harness
                execution.
            </Typography>
            <Typography variant='body2'>
                API write edits names and categories only. Schedules and execution transports require sign-in.
            </Typography>
            <Box>
                {(options.scopes || []).map((scope) => (
                    <FormControlLabel
                        key={scope}
                        control={<Checkbox checked={policy.scopes.includes(scope)} onChange={() => toggleScope(scope)} />}
                        label={scope}
                    />
                ))}
            </Box>
            {options.scopes?.some((scope) => scope.startsWith('draft:')) && (
                <Stack spacing={0.5}>
                    <Typography variant='subtitle1'>Private Agentflows in the CLI</Typography>
                    {options.scopes.includes('draft:write') && (
                        <Typography variant='body2'>
                            <strong>draft:write</strong> saves a supported canvas as a draft. Live stays unchanged.
                        </Typography>
                    )}
                    {options.scopes.includes('draft:check') && (
                        <Typography variant='body2'>
                            <strong>draft:check</strong> runs, reads and stops this key’s checks using the approved test settings.
                        </Typography>
                    )}
                    {options.scopes.includes('flow:create') && (
                        <Typography variant='body2'>
                            <strong>flow:create</strong> requires operator approval and exactly api:read, draft:write and draft:check
                            alongside it. You can start with no resources.
                        </Typography>
                    )}
                    {options.scopes.includes('draft:publish') && (
                        <Typography variant='body2'>
                            <strong>draft:publish</strong> releases a verified draft. Use a separate key with a specific Agentflow grant.
                            Only api:read may be added.
                        </Typography>
                    )}
                </Stack>
            )}
            <Typography variant='h5'>Resources this key may access</Typography>
            <Typography variant='body2'>
                {project
                    ? 'Choose private project targets and team dashboards without public links. A Harness reference allows a dependency only. A Harness target grants the selected operations on the Harness itself.'
                    : 'New keys access no resources. A flow that calls a Harness also requires that Harness and harness:run. Set API access on the flow to make it private.'}
            </Typography>
            {project && (
                <Alert severity='info'>
                    Use project:read to discover and plan, project:write to save drafts and project:check to verify them. Use a separate key
                    for project:publish, optionally with project:read. Use a separate key for project:delete, optionally with project:read.
                    Publish, write or create grants do not imply delete. For traces of this key’s own runs, combine project:trace with
                    harness:read and harness:run. For Query Lab, use a dedicated private Harness key with project:contract:read and
                    optionally project:contract:write to save unapproved contract drafts. Add project:contract:narrow only to allow removing
                    tables from existing managed draft scopes.
                </Alert>
            )}
            {creating && (
                <Alert severity='info'>
                    Choose one creation scope with exactly project:read, project:write and project:check. The key receives access to each
                    new private project it creates. Publication requires an independent key.{' '}
                    {creating === 'project:create:dashflow'
                        ? 'Select a published private Harness under Harness references. You can start without an existing dashboard.'
                        : 'You can start without an existing project. Your operator must approve the components and tests for this key.'}
                </Alert>
            )}
            {options.canGrantAll && (!project || policy.allResources) && (
                <FormControlLabel
                    control={
                        <Checkbox
                            checked={policy.allResources}
                            onChange={(e) => {
                                update('allResources', e.target.checked)
                                setConfirmed(false)
                            }}
                        />
                    }
                    label='All resources in this workspace, including future resources'
                />
            )}
            {policy.allResources && (
                <Alert severity='warning'>
                    <FormControlLabel
                        control={<Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />}
                        label='I confirm this privileged workspace-wide resource grant. Operation and caller restrictions still apply.'
                    />
                </Alert>
            )}
            {!policy.allResources &&
                types.map((type) => (
                    <Box key={type}>
                        <Typography variant='subtitle1'>
                            {
                                {
                                    CHATFLOW: 'Chatflows',
                                    AGENTFLOW: 'Agentflows',
                                    HARNESS: 'Harnesses',
                                    DASHFLOW: 'Dashflows',
                                    HARNESS_REF: 'Harness references'
                                }[type]
                            }
                        </Typography>
                        {choices
                            .filter((r) => r.resourceType === type)
                            .map((r) => {
                                const selected = resources.some((g) => g.resourceType === type && g.resourceId === r.resourceId)
                                return (
                                    <Box key={r.resourceId}>
                                        <FormControlLabel
                                            control={
                                                <Checkbox
                                                    checked={selected}
                                                    disabled={
                                                        project &&
                                                        !selected &&
                                                        (r.projectUnavailable === true ||
                                                            (!!creating &&
                                                                type !== 'HARNESS_REF' &&
                                                                creating !== 'project:create:' + type.toLowerCase()))
                                                    }
                                                    onChange={() =>
                                                        setResources(
                                                            selected
                                                                ? resources.filter(
                                                                      (g) => !(g.resourceType === type && g.resourceId === r.resourceId)
                                                                  )
                                                                : [...resources, { resourceType: type, resourceId: r.resourceId }]
                                                        )
                                                    }
                                                />
                                            }
                                            label={
                                                type === 'HARNESS_REF'
                                                    ? r.name + ' (reference only)'
                                                    : project && r.projectUnavailable
                                                    ? r.name + ' (unavailable for projects)'
                                                    : r.name
                                            }
                                        />
                                        {r.requiredHarnesses?.length > 0 && (
                                            <Typography variant='caption'>
                                                {project ? 'Requires Harness references' : 'Requires Harness grants'} ·{' '}
                                                {r.requiredHarnesses.join(', ')}
                                            </Typography>
                                        )}
                                    </Box>
                                )
                            })}
                    </Box>
                ))}
            {options.dashFlowsMidMove && (
                <Alert severity='info'>Dash Flows storage is mid-move; its grants are kept and can be edited after the next start.</Alert>
            )}
            {unavailable.map((grant) => (
                <Alert severity='warning' key={`${grant.resourceType}:${grant.resourceId}`}>
                    Unavailable resource: {grant.resourceType} {grant.resourceId}. It may have been deleted or you may no longer have
                    access. Remove this grant to save the remaining policy.
                    <Button
                        aria-label={`Remove unavailable ${grant.resourceType} ${grant.resourceId}`}
                        onClick={() =>
                            setResources((current) =>
                                current.filter((r) => !(r.resourceType === grant.resourceType && r.resourceId === grant.resourceId))
                            )
                        }
                    >
                        Remove grant
                    </Button>
                </Alert>
            ))}
            <TextField
                label='Allowed origins (one per line)'
                multiline
                minRows={2}
                value={policy.origins.join('\n')}
                onChange={(e) =>
                    setPolicy((current) => ({
                        ...current,
                        origins: e.target.value.split('\n'),
                        allowNoOrigin: current.origins.filter(Boolean).length ? current.allowNoOrigin : false
                    }))
                }
                helperText='Exact HTTP(S) origins. Empty list allows any origin. No wildcards or Referer fallback.'
            />
            <FormControlLabel
                control={<Checkbox checked={policy.allowNoOrigin} onChange={(e) => update('allowNoOrigin', e.target.checked)} />}
                label='Allow server callers without an Origin header'
            />
            <TextField
                label='Allowed IP addresses or CIDRs (one per line)'
                multiline
                minRows={2}
                value={policy.ips.join('\n')}
                onChange={(e) => update('ips', e.target.value.split('\n'))}
                helperText='Empty list allows any IP. Uses the server’s trusted proxy configuration.'
            />
            <Alert
                severity={
                    policy.allResources || resources.length || creatorPolicy(policy) || (createKind && createKind !== 'dashflow')
                        ? 'info'
                        : 'warning'
                }
            >
                Policy preview: {policy.scopes.length} operations;{' '}
                {policy.allResources ? 'all current and future resources in this workspace' : `${resources.length} selected resources`};{' '}
                {expiresAt ? `expires ${expiresAt}` : 'no expiry'}.{' '}
                {creatorPolicy(policy)
                    ? 'Your server operator must approve this key before it can create private Agentflows.'
                    : createKind && createKind !== 'dashflow'
                    ? 'Each new project gets an exact grant when it is created.'
                    : policy.scopes.length === 0 || (!policy.allResources && resources.length === 0)
                    ? 'This key cannot execute requests yet.'
                    : 'Each request must also pass workspace permissions and caller restrictions.'}
            </Alert>
        </Stack>
    )
}
AccessPolicyEditor.propTypes = {
    policy: PropTypes.object.isRequired,
    setPolicy: PropTypes.func.isRequired,
    resources: PropTypes.array.isRequired,
    setResources: PropTypes.func.isRequired,
    options: PropTypes.object.isRequired,
    expiresAt: PropTypes.string,
    setExpiresAt: PropTypes.func.isRequired,
    confirmed: PropTypes.bool.isRequired,
    setConfirmed: PropTypes.func.isRequired
}
