import { Column, Entity, Index, PrimaryColumn } from 'typeorm'

// One draft document per harness. Approval metadata lives on immutable revisions.
@Entity('query_lab_contract')
@Index('uq_query_lab_contract_harness', ['workspaceId', 'chatflowId'], { unique: true })
export class QueryLabContract {
    @PrimaryColumn({ type: 'varchar', length: 36 })
    id: string

    @Column({ type: 'varchar', length: 36 })
    workspaceId: string

    @Column({ type: 'varchar', length: 36 })
    chatflowId: string

    @Column({ type: 'int', default: 0 })
    revision: number

    @Column({ type: 'text' })
    draftContent: string

    @Column({ type: 'varchar', length: 64 })
    draftContentIdentity: string

    @Column({ type: 'varchar', length: 36, nullable: true })
    draftUpdatedBy: string | null

    @Column({ type: 'varchar', length: 32, nullable: true })
    draftUpdatedAt: string | null

    @Column({ type: 'boolean', default: false })
    draftProposed: boolean
}
