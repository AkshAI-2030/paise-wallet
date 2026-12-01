import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import express from 'express'

const max = Number.MAX_SAFE_INTEGER
const accountId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const error = (status, code, message) => ({ status, body: { error: { code, message } } })
const badRequest = message => error(400, 'INVALID_REQUEST', message)
const missing = () => error(404, 'ACCOUNT_NOT_FOUND', 'Account not found.')
const balanceLimit = () => error(409, 'BALANCE_LIMIT', 'The resulting balance would exceed the supported limit.')
const validAmount = amount => Number.isSafeInteger(amount) && amount > 0
const send = (res, result) => res.status(result.status).json(result.body)

export function createApp(filename) {
  const db = new DatabaseSync(filename)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      balancePaise INTEGER NOT NULL CHECK (balancePaise BETWEEN 0 AND ${max})
    ) STRICT;
    CREATE TABLE IF NOT EXISTS idempotency (
      key TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      response TEXT NOT NULL
    ) STRICT;
  `)
  const insert = db.prepare('INSERT INTO accounts VALUES (?, 0)')
  const find = db.prepare('SELECT id, balancePaise FROM accounts WHERE id = ?')
  const update = db.prepare('UPDATE accounts SET balancePaise = ? WHERE id = ?')
  const findKey = db.prepare('SELECT fingerprint, response FROM idempotency WHERE key = ?')
  const saveKey = db.prepare('INSERT INTO idempotency VALUES (?, ?, ?)')

  function mutate(req, res, input, operation) {
    const key = req.get('Idempotency-Key')
    if (key !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
      return send(res, badRequest('Idempotency-Key must be 1–128 letters, digits, or . _ : - characters.'))
    }
    const fingerprint = JSON.stringify(input)
    db.exec('BEGIN IMMEDIATE')
    let result
    try {
      const previous = key && findKey.get(key)
      if (previous) {
        result = previous.fingerprint === fingerprint
          ? JSON.parse(previous.response)
          : error(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for a different request.')
      } else {
        result = operation()
        if (key) saveKey.run(key, fingerprint, JSON.stringify(result))
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return send(res, result)
  }

  const app = express()
  app.disable('x-powered-by')
  app.use('/api', express.json({ limit: '8kb' }))
  app.get('/api/health', (_req, res) => {
    db.prepare('SELECT 1').get()
    res.json({ status: 'ok' })
  })
  app.post('/api/accounts', (req, res) => mutate(req, res, ['create'], () => {
    const id = randomUUID()
    insert.run(id)
    return { status: 201, body: find.get(id) }
  }))
  app.get('/api/accounts/:id/balance', (req, res) => {
    const account = find.get(req.params.id)
    return send(res, account ? { status: 200, body: account } : missing())
  })
  app.post('/api/accounts/:id/deposits', (req, res) => {
    const { id } = req.params
    const amount = req.body?.amountPaise
    if (!accountId.test(id) || !validAmount(amount)) {
      return send(res, badRequest('Provide an account ID and a positive integer amountPaise.'))
    }
    return mutate(req, res, ['deposit', id, amount], () => {
      const account = find.get(id)
      if (!account) return missing()
      if (amount > max - account.balancePaise) return balanceLimit()
      update.run(account.balancePaise + amount, id)
      return { status: 200, body: find.get(id) }
    })
  })
  app.post('/api/transfers', (req, res) => {
    const { fromAccountId, toAccountId, amountPaise } = req.body ?? {}
    if (typeof fromAccountId !== 'string' || typeof toAccountId !== 'string'
      || !accountId.test(fromAccountId) || !accountId.test(toAccountId)
      || fromAccountId === toAccountId || !validAmount(amountPaise)) {
      return send(res, badRequest('Provide two distinct account IDs and a positive integer amountPaise.'))
    }
    return mutate(req, res, ['transfer', fromAccountId, toAccountId, amountPaise], () => {
      const from = find.get(fromAccountId)
      const to = find.get(toAccountId)
      if (!from || !to) return missing()
      if (from.balancePaise < amountPaise) {
        return error(409, 'INSUFFICIENT_FUNDS', 'The sender has insufficient funds.')
      }
      if (amountPaise > max - to.balancePaise) return balanceLimit()
      update.run(from.balancePaise - amountPaise, fromAccountId)
      update.run(to.balancePaise + amountPaise, toAccountId)
      return { status: 200, body: { amountPaise, from: find.get(fromAccountId), to: find.get(toAccountId) } }
    })
  })
  app.use('/api', (_req, res) => send(res, error(404, 'NOT_FOUND', 'API route not found.')))
  app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))))
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return send(res, badRequest('Invalid JSON.'))
    if (err.type === 'entity.too.large') return send(res, error(413, 'BODY_TOO_LARGE', 'Request body exceeds 8 KB.'))
    if (err.status >= 400 && err.status < 500) return send(res, error(err.status, 'INVALID_REQUEST', 'Invalid request.'))
    console.error(err)
    return send(res, error(500, 'INTERNAL_ERROR', 'The request could not be completed.'))
  })
  return { app, close: () => db.close() }
}
