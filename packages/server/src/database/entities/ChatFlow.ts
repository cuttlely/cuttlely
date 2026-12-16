/* eslint-disable */
import { Entity, Column, CreateDateColumn, UpdateDateColumn, PrimaryGeneratedColumn, VersionColumn } from 'typeorm'
import { ChatflowType, IChatFlow } from '../../Interface'

export enum EnumChatflowType {
    CHATFLOW = 'CHATFLOW',
    AGENTFLOW = 'AGENTFLOW',
    MULTIAGENT = 'MULTIAGENT',
    ASSISTANT = 'ASSISTANT',
    HARNESS = 'HARNESS',
    ETL = 'ETL'
}

/** New flows deliberately preserve public creation; access is never inferred from an absent key. */
export const EXPLICIT_LEGACY_PUBLIC = 'public'

@Entity()
export class ChatFlow implements IChatFlow {
    @PrimaryGeneratedColumn('uuid')
    id: string

    // TypeORM increments this inside every Live UPDATE, including conditional query builders.
    @VersionColumn({ select: false, insert: false, update: false, default: 1 })
    liveGeneration?: number

    // Server-assigned on creation. Promotion can reuse the id of a previously deleted flow.
    @Column({ type: 'varchar', length: 36, nullable: true, select: false, update: false })
    liveIncarnation?: string | null

    // A private CLI shell cannot serve traffic until its verified release clears this marker.
    @Column({ type: 'boolean', default: false })
    cliUnpublished?: boolean

    @Column()
    name: string

    @Column({ type: 'text' })
    flowData: string

    @Column({ nullable: true })
    deployed?: boolean

    @Column({ nullable: true })
    isPublic?: boolean

    @Column({ nullable: true })
    apikeyid?: string

    /** Null preserves the historical public/key-bound decision. */
    @Column({ type: 'varchar', length: 16, nullable: true })
    apiAccessMode?: string | null

    @Column({ nullable: true, type: 'text' })
    chatbotConfig?: string

    @Column({ nullable: true, type: 'text' })
    apiConfig?: string

    @Column({ nullable: true, type: 'text' })
    analytic?: string

    @Column({ nullable: true, type: 'text' })
    speechToText?: string

    @Column({ nullable: true, type: 'text' })
    textToSpeech?: string

    @Column({ nullable: true, type: 'text' })
    followUpPrompts?: string

    @Column({ nullable: true, type: 'text' })
    category?: string

    @Column({ type: 'varchar', length: 20, default: EnumChatflowType.CHATFLOW })
    type?: ChatflowType

    @Column({ type: 'timestamp' })
    @CreateDateColumn()
    createdDate: Date

    @Column({ type: 'timestamp' })
    @UpdateDateColumn()
    updatedDate: Date

    @Column({ nullable: true, type: 'text' })
    mcpServerConfig?: string

    @Column({ nullable: true, type: 'text', select: false })
    webhookSecret?: string | null

    @Column({ nullable: true, default: false })
    webhookSecretConfigured?: boolean

    @Column({ nullable: false, type: 'text' })
    workspaceId: string
}
