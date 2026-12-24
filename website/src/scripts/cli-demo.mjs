const root = document.querySelector('figure.cli')
const play = root.querySelector('.play')
const progress = root.querySelector('progress')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const buttons = root.querySelectorAll('[aria-pressed]')
const captions = root.querySelectorAll('figcaption span')
const examples = [...root.querySelectorAll('.frame')].map((frame, index) => ({
    frame,
    button: buttons[index],
    caption: captions[index],
    command: frame.querySelector('.line span'),
    output: frame.querySelector('pre, .steps'),
    parts: [...frame.querySelectorAll('svg g'), ...frame.querySelectorAll('svg path, [data-step]')]
}))
let current = 0
let timer
let step = progress.max
let playing = !motion.matches
let visible = false

function draw() {
    const { frame, command, output, parts } = examples[current]
    const line = command.getAttribute('aria-label')
    const checked = step - line.length - 5
    if (step <= line.length || step === progress.max) command.textContent = line.slice(0, step)
    frame.classList.toggle('typing', step < line.length)
    const interval = frame.classList.contains('edit') ? 14 : 4
    frame.classList.toggle('checking', checked < parts.length * interval)
    output.style.visibility = checked < 0 ? 'hidden' : ''
    parts.forEach((part, i) => part.classList.toggle('pending', checked < i * interval))
    progress.value = step
}

function show(index) {
    current = index
    const editing = examples[index].frame.classList.contains('edit')
    root.querySelector('.folder').textContent = editing ? '~/studio' : '~/studio/examples'
    progress.max = editing ? 215 : 120
    examples.forEach(({ frame, caption, button }, i) => {
        frame.hidden = i !== current
        caption.setAttribute('aria-hidden', String(i !== current))
        button.setAttribute('aria-pressed', String(i === current))
    })
    step = playing ? 0 : progress.max
    draw()
}

function tick() {
    if (++step >= progress.max) show((current + 1) % examples.length)
    else draw()
}

function sync() {
    clearInterval(timer)
    play.textContent = playing ? 'Pause' : 'Play'
    const running = visible && playing && !document.hidden
    root.querySelector('.shell').classList.toggle('paused', !running)
    if (running) timer = setInterval(tick, 48)
}

examples.forEach(
    ({ button }, i) =>
        (button.onclick = () => {
            playing = false
            sync()
            show(i)
        })
)
play.onclick = () => {
    playing = !playing
    if (playing && step === progress.max) show(current)
    sync()
}
motion.addEventListener('change', () => {
    if (motion.matches) {
        playing = false
        show(current)
        sync()
    }
})
document.addEventListener('visibilitychange', sync)
new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    sync()
}).observe(root)
root.querySelector('.controls').hidden = progress.hidden = false
show(0)
sync()
