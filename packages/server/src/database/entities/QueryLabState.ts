import { Column, Entity, Index, PrimaryColumn } from 'typeorm'

// Optional per-harness Query Lab feature flags. Absent rows behave as every flag off.
@Entity('query_lab_state')
@Index('uq_query_lab_state_harness', ['workspaceId', 'chatflowId'], { unique: true })
export class QueryLabState {
    @PrimaryColumn({ type: 'varchar', length: 36 })
    id: string

    @Column({ type: 'varchar', length: 36 })
    workspaceId: string

    @Column({ type: 'varchar', length: 36 })
    chatflowId: string

    @Column({ type: 'int', default: 0 })
    revision: number

    @Column({ type: 'boolean', default: false })
    contractEnabled: boolean

    @Column({ type: 'boolean', default: false })
    advisoryChecksEnabled: boolean

    @Column({ type: 'boolean', default: false })
    expectedResultsEnabled: boolean

    @Column({ type: 'boolean', default: false })
    lineageEnabled: boolean

    @Column({ type: 'varchar', length: 36, nullable: true })
    activeContractId: string | null

    @Column({ type: 'int', nullable: true })
    activeRevision: number | null
}
