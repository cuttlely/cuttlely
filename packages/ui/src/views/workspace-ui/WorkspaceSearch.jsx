import { useRef, useState } from 'react'
import { Button, Dialog, DialogTitle, DialogContent, List, ListItemButton, ListItemText, TextField, Typography } from '@mui/material'
import { IconSearch } from '@tabler/icons-react'
import { Link } from 'react-router-dom'
import { useWorkspaceNavigation } from './WorkspaceNavigation'
import { useWorkspaceObjects } from './objects'

export default function WorkspaceSearch() {
    const input = useRef(null)
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const navigation = useWorkspaceNavigation()
    const { rows, loading, partial } = useWorkspaceObjects(open)
    const queryValue = query.trim().toLowerCase()
    const features = [
        { name: 'Cuttlely', kind: 'Home · Unite', path: '/workspace/home' },
        ...navigation.areas.flatMap((area) => [
            { name: area.title, kind: area.action, path: area.path },
            ...area.tools.map((tool) => ({ name: tool.title, kind: area.title, path: tool.url }))
        ]),
        ...navigation.settings.map((tool) => ({ name: tool.title, kind: 'Settings', path: tool.url }))
    ]
    const results = [...features, ...rows].filter((row) => `${row.name} ${row.kind}`.toLowerCase().includes(queryValue)).slice(0, 16)
    const close = () => setOpen(false)
    return (
        <>
            <Button
                aria-label='Search workspace'
                title='Search workspace'
                onClick={() => {
                    setQuery('')
                    setOpen(true)
                }}
                sx={{ minWidth: 38, gap: 1 }}
            >
                <IconSearch size={19} aria-hidden='true' />
                <Typography component='span' variant='body2' sx={{ display: { xs: 'none', lg: 'inline' } }}>
                    Search workspace
                </Typography>
            </Button>
            <Dialog
                open={open}
                onClose={close}
                fullWidth
                maxWidth='sm'
                aria-labelledby='workspace-search-title'
                TransitionProps={{ onEntered: () => input.current?.focus() }}
            >
                <DialogTitle id='workspace-search-title'>Search workspace</DialogTitle>
                <DialogContent>
                    <TextField
                        inputRef={input}
                        fullWidth
                        label='Feature or saved item'
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                    <List aria-label='Search results'>
                        {results.map((row) => (
                            <ListItemButton key={`${row.name}:${row.path}`} component={Link} to={row.path} onClick={close}>
                                <ListItemText primary={row.name} secondary={row.kind} />
                            </ListItemButton>
                        ))}
                    </List>
                    <Typography role='status' color='text.secondary'>
                        {loading
                            ? 'Loading saved items…'
                            : partial
                            ? 'Some saved items are unavailable.'
                            : results.length === 0
                            ? 'No matching items.'
                            : ''}
                    </Typography>
                </DialogContent>
            </Dialog>
        </>
    )
}
