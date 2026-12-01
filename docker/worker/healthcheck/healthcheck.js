const http = require('node:http')

const port = process.env.WORKER_PORT || 5566

const app = http.createServer((req, res) => {
    res.writeHead(req.url === '/healthz' ? 200 : 404, { 'Content-Type': 'text/plain' })
    res.end(req.url === '/healthz' ? 'OK' : 'Not found')
})

app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`Healthcheck server listening on port ${port}`)
})
process.on('SIGTERM', () => app.close())
process.on('SIGINT', () => app.close())
