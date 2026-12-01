import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../server/app.js'

async function serve(filename = ':memory:') {
  const { app, close } = createApp(filename)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`

  async function request(path, body, key) {
    const response = await fetch(base + path, body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() }
  }

  return {
    stop: () => new Promise(resolve => server.close(() => { close(); resolve() })),
    async account(key) {
      const { status, body } = await request('/accounts', {}, key)
      assert.equal(status, 201)
      assert.equal(body.balancePaise, 0)
      return body.id
    },
    async balance(id) {
      const { status, body } = await request(`/accounts/${id}/balance`)
      assert.equal(status, 200)
      return body.balancePaise
    },
    deposit: (id, amountPaise, key) => request(`/accounts/${id}/deposits`, { amountPaise }, key),
    transfer: (fromAccountId, toAccountId, amountPaise, key) =>
      request('/transfers', { fromAccountId, toAccountId, amountPaise }, key)
  }
}

async function setup(t) {
  const api = await serve()
  t.after(api.stop)
  const sender = await api.account()
  const receiver = await api.account()
  assert.equal((await api.deposit(sender, 100)).status, 200)
  return { api, sender, receiver }
}

test('a transfer debits the sender and credits the recipient', async t => {
  const { api, sender, receiver } = await setup(t)
  assert.equal((await api.transfer(sender, receiver, 40)).status, 200)
  assert.equal(await api.balance(sender), 60)
  assert.equal(await api.balance(receiver), 40)
})

test('an insufficient-funds refusal leaves both balances unchanged', async t => {
  const { api, sender, receiver } = await setup(t)
  const result = await api.transfer(sender, receiver, 101)
  assert.equal(result.status, 409)
  assert.equal(result.body.error.code, 'INSUFFICIENT_FUNDS')
  assert.equal(await api.balance(sender), 100)
  assert.equal(await api.balance(receiver), 0)
})

test('overlapping transfers from two server instances conserve the total', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'wallet-race-'))
  const filename = join(directory, 'wallet.sqlite')
  const first = await serve(filename)
  const second = await serve(filename)
  t.after(async () => {
    await Promise.all([first.stop(), second.stop()])
    await rm(directory, { recursive: true, force: true })
  })
  const sender = await first.account()
  const receiver = await first.account()
  assert.equal((await first.deposit(sender, 100)).status, 200)
  const results = await Promise.all(Array.from({ length: 20 }, (_, index) =>
    (index % 2 ? first : second).transfer(sender, receiver, 10)))
  assert.equal(results.filter(result => result.status === 200).length, 10)
  const refusals = results.filter(result => result.status === 409)
  assert.equal(refusals.length, 10)
  assert.ok(refusals.every(result => result.body.error.code === 'INSUFFICIENT_FUNDS'))
  assert.equal(await first.balance(sender), 0)
  assert.equal(await second.balance(receiver), 100)
})

test('repeated writes replay their result and changed payloads conflict', async t => {
  const { api, sender, receiver } = await setup(t)
  assert.equal(await api.account('create-1'), await api.account('create-1'))
  const firstDeposit = await api.deposit(sender, 100, 'deposit-1')
  assert.deepEqual(await api.deposit(sender, 100, 'deposit-1'), firstDeposit)
  const [first, second] = await Promise.all([
    api.transfer(sender, receiver, 50, 'transfer-1'),
    api.transfer(sender, receiver, 50, 'transfer-1')
  ])
  assert.equal(first.status, 200)
  assert.deepEqual(first, second)
  const conflict = await api.transfer(sender, receiver, 20, 'transfer-1')
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT')
  assert.equal(await api.balance(sender), 150)
  assert.equal(await api.balance(receiver), 50)
})

test('balances and retry responses survive reopening the database', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'wallet-persistence-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const filename = join(directory, 'wallet.sqlite')
  const first = await serve(filename)
  let id, original
  try {
    id = await first.account()
    original = await first.deposit(id, 250, 'deposit-before-restart')
    assert.equal(original.status, 200)
  } finally {
    await first.stop()
  }
  const second = await serve(filename)
  try {
    assert.deepEqual(await second.deposit(id, 250, 'deposit-before-restart'), original)
    assert.equal(await second.balance(id), 250)
  } finally {
    await second.stop()
  }
})

test('invalid amounts and recipient overflow never change balances', async t => {
  const { api, sender, receiver } = await setup(t)
  for (const amount of [0, -1, 0.5, '5', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await api.deposit(sender, amount)).status, 400)
  }
  assert.equal((await api.deposit(receiver, Number.MAX_SAFE_INTEGER)).status, 200)
  const result = await api.transfer(sender, receiver, 1)
  assert.equal(result.status, 409)
  assert.equal(result.body.error.code, 'BALANCE_LIMIT')
  assert.equal(await api.balance(sender), 100)
  assert.equal(await api.balance(receiver), Number.MAX_SAFE_INTEGER)
})
