import { AppError } from '../errors/appError'

// Read only the persisted flag on the authorized flow. Private access alone is
// insufficient because sessions, scheduled work and nested runs can all use it.
export function assertPublishedFlow(flow: object): void {
    if ('cliUnpublished' in flow && flow.cliUnpublished)
        throw new AppError(409, 'This flow has no Live version. Complete the first verified CLI publish before using it.')
}
