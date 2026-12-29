/* global cy, describe, it */
describe('First-run setup on an empty instance', () => {
    it('opens the old setup link and requires a code before creating an owner', () => {
        cy.request('http://localhost:3000/api/v1/ping').its('status').should('eq', 200)
        cy.visit('http://localhost:3000/organization-setup')
        cy.location('pathname').should('eq', '/setup')
        cy.get('[data-testid="setup-code"]').should('be.visible').and('have.value', '')
        // At the default 1000x660 viewport the lower help sections are below the fold of the scrolling page.
        cy.get('[data-testid="setup-help-docker"]').scrollIntoView().should('be.visible')
        cy.get('[data-testid="setup-help-cli"]').scrollIntoView().should('be.visible')
        cy.get('[data-testid="setup-help-render"]').scrollIntoView().should('be.visible')
        cy.get('[data-testid="setup-code-continue"]').click()
        cy.get('[data-testid="setup-code"]').should('have.attr', 'aria-invalid', 'true')
        cy.get('[data-testid="setup-create-owner"]').should('not.exist')
    })
})
