import { Column, Entity, PrimaryColumn } from 'typeorm'

// Uploaded rows belong to one signed-in person in one workspace. They are never
// embedded in a dashboard definition, portable layout or harness catalog.
@Entity('dash_upload')
export class DashUpload {
    @PrimaryColumn({ type: 'varchar', length: 36 })
    workspaceId!: string
    @PrimaryColumn({ type: 'varchar', length: 36 })
    ownerId!: string
    @PrimaryColumn({ type: 'varchar', length: 36 })
    id!: string
    @Column({ type: 'varchar', length: 120 })
    title!: string
    @Column({ type: 'varchar', length: 64 })
    hash!: string
    @Column({ type: 'varchar', length: 32 })
    importedAt!: string
    @Column({ type: 'int' })
    rowCount!: number
    @Column({ type: 'text', nullable: true })
    columns!: string | null
    @Column({ type: 'text' })
    content!: string
}
