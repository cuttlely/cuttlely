import { Column, Entity, PrimaryColumn } from 'typeorm'

/** An absolute hourly snapshot from one API process, safe to replace on retry. */
@Entity('server_traffic_hour')
export class ServerTrafficHour {
    @PrimaryColumn({ type: 'varchar', length: 13, primaryKeyConstraintName: 'PK_server_traffic_hour' })
    bucket: string

    @PrimaryColumn({ type: 'varchar', length: 36, primaryKeyConstraintName: 'PK_server_traffic_hour' })
    writerId: string

    @Column({ type: 'text' })
    payload: string
}
