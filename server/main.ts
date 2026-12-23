import { createServer } from 'node:http'
import { createListenerCounter } from './listeners.ts'

/** Stand-alone listener counter: `npm run listeners`, port from PORT (default 8787). */
const port = Number(process.env.PORT ?? 8787)
const counter = createListenerCounter()

createServer((request, response) => {
  if (new URL(request.url ?? '/', 'http://localhost').pathname === '/listeners') counter(request, response)
  else response.writeHead(404).end()
}).listen(port, () => console.log(`Listener counter on http://localhost:${port}/listeners`))
