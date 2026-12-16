const root = document.querySelector('.cli')
const controls = root.querySelector('.controls')
const buttons = [...controls.querySelectorAll('button[aria-pressed]')]
const play = controls.querySelector('.play')
const frames = [...root.querySelectorAll('.frame')]
const labels = root.querySelectorAll('figcaption span')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let current = 0
let timer
function show(index) {
    current = index
    frames.forEach((frame, i) => {
        frame.hidden = labels[i].hidden = i !== index
        buttons[i].setAttribute('aria-pressed', String(i === index))
    })
}
function pause() {
    clearInterval(timer)
    timer = undefined
    play.textContent = 'Play'
    root.classList.remove('playing')
}
function start() {
    root.classList.add('playing')
    play.textContent = 'Pause'
    timer = window.setInterval(() => {
        if (current === frames.length - 1) pause()
        else show(current + 1)
    }, 4600)
}
buttons.forEach(
    (button, i) =>
        (button.onclick = () => {
            pause()
            show(i)
        })
)
play.onclick = () => {
    if (timer !== undefined) return pause()
    if (current === frames.length - 1) show(0)
    start()
}
controls.hidden = false
motion.addEventListener('change', () => {
    if (motion.matches) pause()
})
if (!motion.matches) start()
