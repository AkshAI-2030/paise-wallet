import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createApp } from './app.js'
import { openDatabase } from './db.js'

const filename = process.env.WALLET_DB_PATH || 'data/wallet-v2.sqlite'
const port = Number(process.env.PORT || 3000)
if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
const db = openDatabase(filename)
const app = createApp(db)
const server = app.listen(port, '0.0.0.0', () => console.log(`Wallet listening on port ${server.address().port}`))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.close()))
}
