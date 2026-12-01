import { fileURLToPath } from 'node:url'
import express from 'express'
import { errorHandler, invalid, parseAmount, parseId, parseKey, positiveInteger, WalletError } from './http.js'
import { walletService } from './wallet.js'

export function createApp(db) {
  const app = express()
  const api = express.Router()
  const wallet = walletService(db)
  const send = (res, result) => res.status(result.status).json(result.body)

  app.disable('x-powered-by')
  api.use(express.json({ limit: '8kb' }))
  api.get('/health', (_req, res) => res.json({ status: 'ok' }))
  api.get('/accounts', (_req, res) => res.json(wallet.list()))
  api.post('/accounts', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
    if (!name || name.length > 100) throw invalid('Name must contain 1–100 characters.')
    res.status(201).json(wallet.create(name))
  })
  api.get('/accounts/:id/balance', (req, res) => res.json(wallet.account(parseId(req.params.id))))
  api.post('/accounts/:id/deposit', (req, res) => {
    send(res, wallet.deposit(parseId(req.params.id), parseAmount(req.body?.amount), parseKey(req)))
  })
  api.post('/transfers', (req, res) => {
    const { fromAccountId, toAccountId, amount } = req.body ?? {}
    if (!positiveInteger(fromAccountId) || !positiveInteger(toAccountId)) throw invalid('Account IDs must be positive safe integers.')
    send(res, wallet.transfer(fromAccountId, toAccountId, parseAmount(amount), parseKey(req)))
  })
  api.use(() => { throw new WalletError(404, 'NOT_FOUND', 'API route not found.') })
  app.use('/api', api)
  app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))))
  app.use(errorHandler)
  return app
}
