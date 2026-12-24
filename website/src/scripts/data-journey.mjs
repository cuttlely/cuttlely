for (const step of document.querySelectorAll('#governed-data details')) {
    step.addEventListener('toggle', () => {
        if (!step.open) step.querySelector('video')?.pause()
    })
}
