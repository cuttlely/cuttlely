import { Column, Entity, Index, PrimaryColumn } from 'typeorm'

// Immutable approved contract revisions. Content never changes after insert.
@Entity('query_lab_contract_revision')
@Index('uq_query_lab_contract_revision', ['contractId', 'revision'], { unique: true })
@Index('idx_query_lab_contract_revision_harness', ['workspaceId', 'chatflowId'])
export class QueryLabContractRevision {
    @PrimaryColumn({ type: 'varchar', length: 36 })
    id: string

    @Column({ type: 'varchar', length: 36 })
    workspaceId: string

    @Column({ type: 'varchar', length: 36 })
    chatflowId: string

    @Column({ type: 'varchar', length: 36 })
    contractId: string

    @Column({ type: 'int' })
    revision: number

    @Column({ type: 'int' })
    schemaVersion: number

    @Column({ type: 'text' })
    content: string

    @Column({ type: 'varchar', length: 64 })
    contentIdentity: string

    @Column({ type: 'varchar', length: 36 })
    ownerId: string

    @Column({ type: 'varchar', length: 36 })
    approverId: string

    @Column({ type: 'varchar', length: 32 })
    approvedAt: string

    @Column({ type: 'text' })
    sourceBindings: string

    @Column({ type: 'varchar', length: 128 })
    graphRevision: string
}
