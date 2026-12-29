/* global cy, describe, it */
describe('First-run setup on an empty instance', () => {
    it('opens the old setup link and requires a code before creating an owner', () => {
        cy.request('http://localhost:3000/api/v1/ping').its('status').should('eq', 200)
        cy.visit('http://localhost:3000/organization-setup')
        cy.location('pathname').should('eq', '/setup')
        cy.get('[data-testid="setup-code"]').should('be.visible').and('have.value', '')
        cy.get('[data-testid="setup-help-docker"]').should('be.visible')
        cy.get('[data-testid="setup-help-cli"]').should('be.visible')
        cy.get('[data-testid="setup-help-render"]').should('be.visible')
        cy.get('[data-testid="setup-code-continue"]').click()
        cy.get('[data-testid="setup-code"]').should('have.attr', 'aria-invalid', 'true')
        cy.get('[data-testid="setup-create-owner"]').should('not.exist')
    })
})
