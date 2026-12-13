import { Between, DataSource, LessThan } from 'typeorm'
import { ServerTrafficHour } from '../database/entities/ServerTrafficHour'

export function createTrafficStore(getSource: () => DataSource) {
    let isolated: Promise<DataSource> | undefined

    async function repository() {
        const source = getSource()
        if (!source.isInitialized) throw new Error('The application database is unavailable.')
        if (source.options.type !== 'sqlite' || source.options.database === ':memory:') return source.getRepository(ServerTrafficHour)

        // A file-backed SQLite connection is shared by all callers on a DataSource.
        // Use our own connection so a checkpoint cannot join another operation's transaction.
        isolated ??= new DataSource({
            type: 'sqlite',
            database: source.options.database,
            entities: [ServerTrafficHour]
        })
            .initialize()
            .then(async (db) => {
                try {
                    await db.query('PRAGMA busy_timeout = 250')
                    return db
                } catch (error) {
                    await db.destroy()
                    throw error
                }
            })
            .catch((error) => {
                isolated = undefined
                throw error
            })
        return (await isolated).getRepository(ServerTrafficHour)
    }

    return {
        async read(since: string, through: string) {
            return (await repository()).findBy({ bucket: Between(since, through) })
        },
        async write(rows: ServerTrafficHour[]) {
            if (rows.length) await (await repository()).upsert(rows, ['bucket', 'writerId'])
        },
        async prune(before: string) {
            await (await repository()).delete({ bucket: LessThan(before) })
        },
        async close() {
            const db = await isolated?.catch(() => undefined)
            if (db?.isInitialized) await db.destroy()
            isolated = undefined
        }
    }
}
