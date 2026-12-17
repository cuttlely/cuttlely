import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

// A deleted flow leaves its request identity behind. Never cascade this record or store a canvas or response here.
@Entity('cli_flow_request')
@Index('uq_cli_flow_request_owner', ['workspaceId', 'principalId', 'requestId'], { unique: true })
@Index('uq_cli_flow_request_target', ['flowId', 'liveIncarnation'], { unique: true })
export class CliFlowRequest {
    @PrimaryGeneratedColumn('uuid')
    id: string

    @Column({ type: 'varchar', length: 36, update: false })
    principalId: string

    @Column({ type: 'varchar', length: 36, update: false })
    workspaceId: string

    @Column({ type: 'varchar', length: 128, update: false })
    requestId: string

    @Column({ type: 'varchar', length: 16, update: false })
    operation: string

    @Column({ type: 'varchar', length: 64, update: false })
    digest: string

    @Column({ type: 'varchar', length: 36, update: false })
    flowId: string

    @Column({ type: 'varchar', length: 36, update: false })
    liveIncarnation: string

    @Column({ type: 'varchar', length: 64, update: false })
    policyHash: string

    @CreateDateColumn({ update: false })
    createdDate: Date
}
