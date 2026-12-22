import { BOUNDED_CHAT_MODEL_CAPABILITIES, chatModelInvokeWithOptions, disableModelRetries } from '../builder/model'
import { classifyModelError, invokeQueryLabModel, resolveModelContextTokens, validateQueryLabLlm } from './modelAdapter'
import { QueryLabError } from './suggestionTypes'

describe('Query Lab modelAdapter & builder/model wrapper', () => {
    const validLlm = {
        provider: 'chatOpenAI',
        model: 'gpt-4o-mini',
        credentialId: 'cred-1',
        temperature: 0
    }

    const fakeComponentNodes = {
        chatOpenAI: {
            category: 'Chat Models',
            filePath: '/unused',
            credential: { credentialNames: ['openAIApi'] },
            inputs: [
                { name: 'modelName', type: 'string' },
                { name: 'temperature', type: 'number' }
            ]
        },
        customUnsupported: {
            category: 'Chat Models',
            filePath: '/unused',
            credential: { credentialNames: ['customApi'] },
            inputs: [{ name: 'modelName', type: 'string' }]
        }
    }

    test('validateQueryLabLlm accepts allowlisted installed provider with compatible workspace credential', async () => {
        const validated = await validateQueryLabLlm(validLlm, 'ws-1', {
            getWorkspaceContext: async () => ({ componentNodes: fakeComponentNodes as any, flowOptions: { workspaceId: 'ws-1' } }),
            assertCredentialInWorkspace: async () => {},
            getWorkspaceCredentials: async () => [{ id: 'cred-1', credentialName: 'openAIApi' }]
        })
        expect(validated.llm).toEqual(validLlm)
        expect(validated.supportsTemperature).toBe(true)
    })

    test('validateQueryLabLlm rejects non-allowlisted providers with 422 QL_MODEL_UNSUPPORTED', async () => {
        await expect(
            validateQueryLabLlm({ ...validLlm, provider: 'customUnsupported' }, 'ws-1', {
                getWorkspaceContext: async () => ({ componentNodes: fakeComponentNodes as any, flowOptions: {} }),
                assertCredentialInWorkspace: async () => {},
                getWorkspaceCredentials: async () => [{ id: 'cred-1', credentialName: 'customApi' }]
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })
    })

    test('validateQueryLabLlm rejects incompatible credential type with 403 QL_FORBIDDEN', async () => {
        await expect(
            validateQueryLabLlm(validLlm, 'ws-1', {
                getWorkspaceContext: async () => ({ componentNodes: fakeComponentNodes as any, flowOptions: {} }),
                assertCredentialInWorkspace: async () => {},
                getWorkspaceCredentials: async () => [{ id: 'cred-1', credentialName: 'anthropicApi' }]
            })
        ).rejects.toMatchObject({ statusCode: 403, code: 'QL_FORBIDDEN' })
    })

    test('validateQueryLabLlm rejects revoked/missing workspace credential with 409 QL_CREDENTIAL_CHANGED', async () => {
        await expect(
            validateQueryLabLlm(validLlm, 'ws-1', {
                getWorkspaceContext: async () => ({ componentNodes: fakeComponentNodes as any, flowOptions: {} }),
                assertCredentialInWorkspace: async () => {
                    throw new Error('not found')
                },
                getWorkspaceCredentials: async () => []
            })
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CREDENTIAL_CHANGED' })
    })

    test('validateQueryLabLlm rejects unsupported non-0/1 temperature on fixed-temperature reasoning models', async () => {
        await expect(
            validateQueryLabLlm({ ...validLlm, model: 'o3-mini', temperature: 0.7 }, 'ws-1', {
                getWorkspaceContext: async () => ({ componentNodes: fakeComponentNodes as any, flowOptions: {} }),
                assertCredentialInWorkspace: async () => {},
                getWorkspaceCredentials: async () => [{ id: 'cred-1', credentialName: 'openAIApi' }]
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })
    })

    test('classifyModelError sanitizes secret-bearing upstream exceptions into fixed QueryLabError', () => {
        const secretErr = new Error(
            'Request failed for https://user:supersecret@api.example.com with zz-synthetic-live-SYNTHETIC-SECRET-99999'
        )
        const classified = classifyModelError(secretErr, 'req-123')
        expect(classified).toBeInstanceOf(QueryLabError)
        expect(classified.statusCode).toBe(502)
        expect(classified.code).toBe('QL_MODEL_UNAVAILABLE')
        expect(classified.message).not.toContain('zz-synthetic-live-SYNTHETIC-SECRET-99999')
        expect(classified.message).not.toContain('supersecret')
        expect(classified.message).not.toContain('api.example.com')

        const timeoutErr = Object.assign(new Error('timed out with zz-synthetic-secret-abc'), { name: 'TimeoutError' })
        const classifiedTimeout = classifyModelError(timeoutErr, 'req-456')
        expect(classifiedTimeout.statusCode).toBe(504)
        expect(classifiedTimeout.code).toBe('QL_MODEL_TIMEOUT')
        expect(classifiedTimeout.message).not.toContain('zz-synthetic-secret-abc')
    })

    test('invokeQueryLabModel propagates AbortSignal and timeout and sanitizes provider failures', async () => {
        const validated = {
            llm: validLlm,
            componentNodes: fakeComponentNodes as any,
            flowOptions: { workspaceId: 'ws-1' },
            supportsTemperature: true
        }

        const ac = new AbortController()
        let receivedSignal: AbortSignal | undefined
        let receivedTimeout: number | undefined

        await expect(
            invokeQueryLabModel({
                validated,
                messages: [{ role: 'user', content: 'hi' }],
                signal: ac.signal,
                timeoutMs: 1500,
                requestId: 'req-1',
                deps: {
                    invokeModel: async (_m, _nodes, _opts, _msgs, invOpts) => {
                        receivedSignal = invOpts?.signal
                        receivedTimeout = invOpts?.timeoutMs
                        throw new Error('upstream 500 Authorization: Bearer zz-synthetic-secret-do-not-leak')
                    }
                }
            })
        ).rejects.toMatchObject({
            statusCode: 502,
            code: 'QL_MODEL_UNAVAILABLE'
        })

        expect(receivedSignal).toBe(ac.signal)
        expect(receivedTimeout).toBe(1500)
    })

    test('chatModelInvokeWithOptions rejects unknown non-chat-model component cleanly', async () => {
        await expect(
            chatModelInvokeWithOptions({ name: 'notAModel', inputs: {} }, {}, {}, [{ role: 'user', content: 'hi' }])
        ).rejects.toThrow('"notAModel" is not a chat model.')
    })

    test('rejects adapters without verified output-token bounds (chatTogetherAI, chatCohere, chatFireworks)', async () => {
        for (const provider of ['chatTogetherAI', 'chatCohere', 'chatFireworks']) {
            await expect(
                validateQueryLabLlm({ provider, model: 'test-model', credentialId: 'cred-1', temperature: 0 }, 'ws-1', {
                    getWorkspaceContext: async () => ({
                        componentNodes: {
                            [provider]: {
                                name: provider,
                                category: 'Chat Models',
                                filePath: '/fake/model.js',
                                credential: { credentialNames: ['testApi'] },
                                inputs: []
                            } as any
                        },
                        flowOptions: {}
                    }),
                    assertCredentialInWorkspace: async () => {},
                    getWorkspaceCredentials: async () => [{ id: 'cred-1', credentialName: 'testApi' }]
                })
            ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })
        }
    })

    test('BOUNDED_CHAT_MODEL_CAPABILITIES maps provider-specific output-token keys accurately', () => {
        expect(BOUNDED_CHAT_MODEL_CAPABILITIES.chatAnthropic.maxOutputInputKey).toBe('maxTokensToSample')
        expect(BOUNDED_CHAT_MODEL_CAPABILITIES.awsChatBedrock.maxOutputInputKey).toBe('max_tokens_to_sample')
        expect(BOUNDED_CHAT_MODEL_CAPABILITIES.chatGoogleGenerativeAI.maxOutputInputKey).toBe('maxOutputTokens')
        expect(BOUNDED_CHAT_MODEL_CAPABILITIES.chatMistralAI.maxOutputInputKey).toBe('maxOutputTokens')
        expect(BOUNDED_CHAT_MODEL_CAPABILITIES.chatOpenAI.maxOutputInputKey).toBe('maxTokens')
    })

    test('disableModelRetries zeros LangChain caller, sub-model callers, and SDK client retry settings', async () => {
        class FakeCaller {
            maxRetries: number
            constructor(opts: { maxRetries: number }) {
                this.maxRetries = opts.maxRetries
            }
        }
        const fakeModel: any = {
            maxRetries: 6,
            caller: new FakeCaller({ maxRetries: 6 }),
            clientConfig: { apiKey: 'zz-synthetic-key', maxRetries: 2 },
            clientOptions: { maxRetries: 2 },
            client: {
                maxRetries: 2,
                config: { maxAttempts: () => Promise.resolve(3) }
            },
            completions: {
                caller: new FakeCaller({ maxRetries: 6 }),
                clientConfig: { maxRetries: 2 }
            },
            responses: {
                caller: new FakeCaller({ maxRetries: 6 })
            }
        }
        disableModelRetries(fakeModel)
        expect(fakeModel.maxRetries).toBe(0)
        expect(fakeModel.caller.maxRetries).toBe(0)
        expect(fakeModel.clientConfig.maxRetries).toBe(0)
        expect(fakeModel.clientOptions.maxRetries).toBe(0)
        expect(fakeModel.client.maxRetries).toBe(0)
        expect(await fakeModel.client.config.maxAttempts()).toBe(1)
        expect(fakeModel.completions.caller.maxRetries).toBe(0)
        expect(fakeModel.completions.clientConfig.maxRetries).toBe(0)
        expect(fakeModel.responses.caller.maxRetries).toBe(0)
    })

    test('resolveModelContextTokens respects smaller-context models and larger-context models', () => {
        expect(resolveModelContextTokens('chatOpenAI', 'gpt-4')).toBe(8192)
        expect(resolveModelContextTokens('chatAnthropic', 'claude-3-5-sonnet-latest')).toBe(200000)
        expect(resolveModelContextTokens('chatOpenAI', 'gpt-4o-mini')).toBe(128000)
    })
})
