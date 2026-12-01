# Paise Wallet

A small wallet API and dashboard for creating named accounts, depositing demo funds, transferring between accounts, and reading balances. Built with React, Vite, Express, and SQLite via better-sqlite3.

## Run

Use Node.js 22.11 or later in the 22.x line and npm.

```sh
npm ci
npm run dev    # dashboard http://localhost:5173, API http://localhost:3000
npm test       # Vitest + Supertest
npm start      # builds and serves both at http://localhost:3000
```

Run the two startup commands separately. The database defaults to `data/wallet-v2.sqlite` and initializes on startup. The filename keeps demo data from the earlier UUID schema intact. Set `WALLET_DB_PATH` to use another file or `:memory:` for temporary data. `PORT` changes the backend port. The development proxy targets port 3000.

## API

Send JSON with `Content-Type: application/json`. Accounts have shape `{ id, name, balance }`. IDs and all paise values are integers.

| Method and path | Example JSON request | Successful response |
| --- | --- | --- |
| `POST /api/accounts` | `{"name":"Alice"}` | 201 with the new account and zero balance |
| `POST /api/accounts/:id/deposit` | `{"amount":100000}` | 200 with the updated account |
| `POST /api/transfers` | `{"fromAccountId":1,"toAccountId":2,"amount":25000}` | 200 with `{ transferId, amount, from, to }` |
| `GET /api/accounts/:id/balance` | — | 200 with the account |
| `GET /api/accounts` | — | 200 with the array of accounts |
| `GET /api/health` | — | 200 with `{"status":"ok"}` |

Errors use `{"error":{"code":"…","message":"…"}}`. Invalid inputs return 400, missing accounts return 404, and insufficient funds, balance overflow, and idempotency conflicts return 409.

## Manual verification

Import [the Postman collection](postman/WalletAPI.postman_collection.json) and run it in order against a running server. The collection defaults to `http://localhost:3000`. It creates fresh Alice and Bob accounts, captures their IDs, generates a fresh retry key each run, then verifies deposits, transfers, refusals, and final balances. In the dashboard, create two accounts, deposit 100 paise, send 40, and check the balances of 60 and 40 paise.

## Database and correctness

- `accounts` stores IDs, names, balances, and creation timestamps. SQLite constrains balances to integers between zero and JavaScript’s maximum safe integer.
- `transfers` records successful transfers with an ID, two account foreign keys, amount, and timestamp.
- `idempotency_keys` stores the key, operation scope, normalized request fingerprint, successful response status and body, and timestamp. A composite primary key enforces uniqueness within each scope.

Integer paise give exact addition and subtraction. The transfer starts an immediate SQLite transaction before reading balances. A conditional debit requires sufficient funds and must update exactly one row. The credit, transfer record, and optional retry record commit together. A credit failure rolls the debit back. SQLite foreign keys, a five-second busy timeout, and WAL for file-backed databases are configured at startup.

Send a unique `Idempotency-Key` with a deposit or transfer and reuse it with the same payload when retrying. Deposits scope keys to the target account. Transfers share a transfer scope. A matching retry returns the original status and body, even if balances have since changed. A changed payload within the same scope returns 409. Failed requests leave keys available for another attempt.

The concurrency test starts ten HTTP requests in one Node.js process. From 10,000 paise, exactly three transfers of 3,000 succeed, seven are refused, and the final balances are 1,000 and 9,000 paise. This test covers concurrent HTTP requests within one process. Multi-process contention is outside the test coverage.

## Limits and next step

The dashboard is for demo funds, with an API that allows anyone to list and modify accounts. Account listing and retry records grow with usage. A real wallet should use an immutable double-entry ledger and reconcile recorded movements against balances.

The included Render Blueprint builds the frontend and serves it with Express. A free instance can lose its database on restart or redeploy. A persistent instance can store the SQLite file on an attached disk by setting `WALLET_DB_PATH` to a path on that disk.
