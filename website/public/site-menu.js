const menu = document.querySelector('header [data-site-menu]')
const summary = menu?.querySelector('summary')

if (menu && summary) {
    document.addEventListener('click', (event) => {
        if (menu.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false
    })
    menu.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && menu.open) {
            event.preventDefault()
            menu.open = false
            summary.focus()
        }
    })
}
