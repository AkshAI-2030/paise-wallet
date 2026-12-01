import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { openDatabase } from '../server/db.js'

const deposit = (api, id, amount) => api.post(`/api/accounts/${id}/deposit`).send({ amount })
const transfer = (api, amount, fromAccountId = 1, toAccountId = 2) =>
  api.post('/api/transfers').send({ fromAccountId, toAccountId, amount })
const balances = async api => (await api.get('/api/accounts').expect(200)).body.map(row => row.balance)
const create = (api, name) => api.post('/api/accounts').send({ name })

describe('wallet API', () => {
  let db, api
  beforeEach(async () => {
    db = openDatabase(':memory:')
    api = request(createApp(db))
    await create(api, 'Alice').expect(201)
    await create(api, 'Bob').expect(201)
  })
  afterEach(() => db.close())

  it('creates a named account with a zero balance', async () => {
    await create(api, '  Carol  ').expect(201, { id: 3, name: 'Carol', balance: 0 })
    await api.get('/api/accounts/3/balance').expect(200, { id: 3, name: 'Carol', balance: 0 })
    await api.get('/api/health').expect(200, { status: 'ok' })
  })

  it('deposits integer paise', async () => {
    await deposit(api, 1, 500).expect(200, { id: 1, name: 'Alice', balance: 500 })
    expect(await balances(api)).toEqual([500, 0])
  })

  it('transfers money and records the transfer ID', async () => {
    await deposit(api, 1, 100).expect(200)
    await transfer(api, 40).expect(200, {
      transferId: 1, amount: 40,
      from: { id: 1, name: 'Alice', balance: 60 },
      to: { id: 2, name: 'Bob', balance: 40 }
    })
    expect(await balances(api)).toEqual([60, 40])
    expect(db.prepare('SELECT amount FROM transfers WHERE id = 1').get()).toEqual({ amount: 40 })
  })

  it('leaves both balances and the transfer table unchanged when funds are insufficient', async () => {
    await deposit(api, 1, 100).expect(200)
    await deposit(api, 2, 10).expect(200)
    const before = await balances(api)
    const response = await transfer(api, 101).expect(409)
    expect(response.body.error.code).toBe('INSUFFICIENT_FUNDS')
    expect(await balances(api)).toEqual(before)
    expect(db.prepare('SELECT count(*) AS count FROM transfers').get().count).toBe(0)
  })

  it('rejects invalid amounts, IDs, and missing accounts', async () => {
    for (const amount of [-1, 0, 0.5, '100', Number.MAX_SAFE_INTEGER + 1]) {
      await deposit(api, 1, amount).expect(400)
      await transfer(api, amount).expect(400)
    }
    await api.get('/api/accounts/not-an-id/balance').expect(400)
    await transfer(api, 1, '1').expect(400)
    await transfer(api, 1, 1, 99).expect(404)
    expect(await balances(api)).toEqual([0, 0])
  })

  it('refuses a self-transfer', async () => {
    await deposit(api, 1, 100).expect(200)
    await transfer(api, 40, 1, 1).expect(400)
    expect(await balances(api)).toEqual([100, 0])
  })

  it('replays a deposit once and scopes the key to that account', async () => {
    const first = await deposit(api, 1, 100).set('Idempotency-Key', 'deposit-1').expect(200)
    await deposit(api, 1, 20).expect(200)
    await deposit(api, 1, 100).set('Idempotency-Key', 'deposit-1').expect(200, first.body)
    await deposit(api, 2, 20).set('Idempotency-Key', 'deposit-1').expect(200)
    expect(await balances(api)).toEqual([120, 20])
  })

  it('applies two simultaneous copies of a transfer only once', async () => {
    await deposit(api, 1, 100).expect(200)
    const results = await Promise.all(Array.from({ length: 2 }, () =>
      transfer(api, 40).set('Idempotency-Key', 'transfer-1').expect(200)))
    expect(results[0].body).toEqual(results[1].body)
    expect(await balances(api)).toEqual([60, 40])
    expect(db.prepare('SELECT count(*) AS count FROM transfers').get().count).toBe(1)
  })

  it('rejects changed payloads for a used key', async () => {
    await deposit(api, 1, 100).set('Idempotency-Key', 'key').expect(200)
    const response = await deposit(api, 1, 50).set('Idempotency-Key', 'key').expect(409)
    expect(response.body.error.code).toBe('IDEMPOTENCY_CONFLICT')
    expect(await balances(api)).toEqual([100, 0])
  })

  it('conserves funds across ten simultaneous HTTP transfers in one process', async () => {
    await deposit(api, 1, 10000).expect(200)
    const results = await Promise.all(Array.from({ length: 10 }, () => transfer(api, 3000)))
    expect(results.map(result => result.status).sort()).toEqual([200, 200, 200, 409, 409, 409, 409, 409, 409, 409])
    expect(results.filter(result => result.status === 409).every(
      result => result.body.error.code === 'INSUFFICIENT_FUNDS')).toBe(true)
    expect(await balances(api)).toEqual([1000, 9000])
  })

  it('rolls back the debit when credit would overflow and leaves the key available', async () => {
    await deposit(api, 1, 100).expect(200)
    await deposit(api, 2, Number.MAX_SAFE_INTEGER).expect(200)
    const response = await transfer(api, 40).set('Idempotency-Key', 'retry').expect(409)
    expect(response.body.error.code).toBe('BALANCE_LIMIT')
    expect(await balances(api)).toEqual([100, Number.MAX_SAFE_INTEGER])
    expect(db.prepare('SELECT count(*) AS count FROM transfers').get().count).toBe(0)
    await api.post('/api/transfers').send({ fromAccountId: 2, toAccountId: 1, amount: 40 }).expect(200)
    await transfer(api, 40).set('Idempotency-Key', 'retry').expect(200)
    expect(await balances(api)).toEqual([100, Number.MAX_SAFE_INTEGER])
  })
})

it('persists balances, transfer rows and retry records across database reopen', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'paise-wallet-'))
  let db
  try {
    const path = join(directory, 'wallet.sqlite')
    db = openDatabase(path)
    const api = request(createApp(db))
    await create(api, 'Alice').expect(201)
    await create(api, 'Bob').expect(201)
    await deposit(api, 1, 500).expect(200)
    const first = await transfer(api, 100).set('Idempotency-Key', 'persist').expect(200)
    db.close()
    db = openDatabase(path)
    const reopened = request(createApp(db))
    await transfer(reopened, 100).set('Idempotency-Key', 'persist').expect(200, first.body)
    expect(await balances(reopened)).toEqual([400, 100])
    expect(db.prepare('SELECT count(*) AS count FROM transfers').get().count).toBe(1)
  } finally {
    if (db?.open) db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
