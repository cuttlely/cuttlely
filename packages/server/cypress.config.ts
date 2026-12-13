import { defineConfig } from 'cypress'

export default defineConfig({
    e2e: {
        setupNodeEvents(on) {
            on('after:run', (results) => {
                if (process.env.CI && (!('totalPassed' in results) || results.totalPassed < 1)) {
                    throw new Error('Cypress CI needs at least one passing browser test')
                }
            })
        }
    }
})
