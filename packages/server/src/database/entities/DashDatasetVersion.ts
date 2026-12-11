import { Column, Entity, PrimaryColumn } from 'typeorm'

// Immutable revisions. Imported layouts never carry a dataset's SQL or its verification stamp.
@Entity('dash_dataset_version')
export class DashDatasetVersion {
    @PrimaryColumn({ type: 'varchar', length: 36 })
    workspaceId!: string

    @PrimaryColumn({ type: 'varchar', length: 36 })
    harnessId!: string

    @PrimaryColumn({ type: 'varchar', length: 36 })
    datasetId!: string

    @PrimaryColumn({ type: 'int' })
    version!: number

    @Column({ type: 'varchar', length: 160 })
    title!: string

    @Column({ type: 'varchar', length: 160 })
    nodeId!: string

    @Column({ type: 'varchar', length: 64 })
    guardHash!: string

    @Column({ type: 'text' })
    specification!: string
}
