import { MAX } from './db.js'
import { invalid, WalletError } from './http.js'

export function walletService(db) {
  const create = db.prepare('INSERT INTO accounts (name) VALUES (?)')
  const find = db.prepare('SELECT id, name, balance FROM accounts WHERE id = ?')
  const list = db.prepare('SELECT id, name, balance FROM accounts ORDER BY id')
  const credit = db.prepare('UPDATE accounts SET balance = balance + ? WHERE id = ? AND balance <= ?')
  const debit = db.prepare('UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?')
  const record = db.prepare('INSERT INTO transfers (from_account_id, to_account_id, amount) VALUES (?, ?, ?)')
  const findKey = db.prepare('SELECT request_fingerprint, response_status, response_body FROM idempotency_keys WHERE operation_scope = ? AND key = ?')
  const saveKey = db.prepare('INSERT INTO idempotency_keys (operation_scope, key, request_fingerprint, response_status, response_body) VALUES (?, ?, ?, ?, ?)')

  function account(id) {
    const row = find.get(id)
    if (!row) throw new WalletError(404, 'ACCOUNT_NOT_FOUND', 'Account not found.')
    return row
  }

  function addFunds(id, amount) {
    if (credit.run(amount, id, MAX - amount).changes !== 1) {
      throw new WalletError(409, 'BALANCE_LIMIT', 'The resulting balance exceeds the supported limit.')
    }
  }

  // Take the write lock before looking up an account or idempotency key.
  const write = db.transaction((scope, key, input, operation) => {
    const fingerprint = JSON.stringify(input)
    const previous = key && findKey.get(scope, key)
    if (previous) {
      if (previous.request_fingerprint !== fingerprint) {
        throw new WalletError(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for a different request.')
      }
      return { status: previous.response_status, body: JSON.parse(previous.response_body) }
    }
    const result = { status: 200, body: operation() }
    if (key) saveKey.run(scope, key, fingerprint, result.status, JSON.stringify(result.body))
    return result
  })

  return {
    create: name => account(create.run(name).lastInsertRowid),
    account,
    list: () => list.all(),
    deposit: (id, amount, key) => write.immediate(`deposit:${id}`, key, [amount], () => {
      account(id)
      addFunds(id, amount)
      return account(id)
    }),
    transfer: (fromId, toId, amount, key) => write.immediate('transfer', key, [fromId, toId, amount], () => {
      if (fromId === toId) throw invalid('Choose two different accounts.')
      account(fromId)
      account(toId)
      if (debit.run(amount, fromId, amount).changes !== 1) {
        throw new WalletError(409, 'INSUFFICIENT_FUNDS', 'The sender has insufficient funds.')
      }
      addFunds(toId, amount)
      const { lastInsertRowid } = record.run(fromId, toId, amount)
      return { transferId: lastInsertRowid, amount, from: account(fromId), to: account(toId) }
    })
  }
}
