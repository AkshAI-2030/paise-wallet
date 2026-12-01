# Paise Wallet

An Express API and React demo for creating wallet accounts, depositing demo funds, transferring between accounts, and looking up balances. Amounts are integer paise.

## Run locally

With Node.js 22.11 or later in the 22.x line, run `npm ci && npm run build && npm start` and open http://localhost:3000. Run `npm test` for the integration tests.

The service uses `data/wallet.sqlite` by default. Set `WALLET_DB_PATH` to change the database location or use `:memory:` for a temporary database. Set `PORT` to change the listening port.

## API

Send JSON with `Content-Type: application/json` for deposits and transfers.

| Method and path | JSON input | Success |
| --- | --- | --- |
| `POST /api/accounts` | No body required | 201 with `{ id, balancePaise }`, initially zero |
| `POST /api/accounts/:id/deposits` | `{ "amountPaise": 500 }` | 200 with the updated account |
| `POST /api/transfers` | `{ "fromAccountId": "…", "toAccountId": "…", "amountPaise": 125 }` | 200 with `{ amountPaise, from, to }` |
| `GET /api/accounts/:id/balance` | — | 200 with `{ id, balancePaise }` |
| `GET /api/health` | — | 200 with `{ "status": "ok" }` |

Errors return `{ error: { code, message } }`. Invalid inputs return 400, missing accounts return 404, and insufficient funds, balance overflow, or idempotency conflicts return 409.

Each write accepts an optional `Idempotency-Key` header. Use a new unique key for each intended operation and reuse it only when retrying that operation. A matching retry returns the original status and body, including an original business refusal. To try a refused operation again after changing the account balance, use a fresh key. Reusing a key with another operation or different inputs returns 409.

## Implementation

Every write begins a SQLite `BEGIN IMMEDIATE` transaction. This acquires the write lock before balances are read, so competing requests cannot both spend the same funds. Both sides of a transfer and its optional retry record commit together. SQLite enforces nonnegative integer balances and the API caps amounts and balances at JavaScript’s maximum safe integer.

Tests cover successful and refused transfers, concurrent requests through two server instances sharing a database, repeated requests, restart persistence, invalid amounts, and overflow. The public demo uses test funds and anyone with an account ID can use that account.

## Deploy

The included Render Blueprint builds the React demo and serves it from the same Express process as the API. On Render’s free plan, the filesystem can reset on restarts or redeploys. To retain demo data on Render, attach a persistent disk on a paid instance and set `WALLET_DB_PATH` to a file on that disk. [Render free plan documentation](https://render.com/docs/free)

## With more time

Add an append-only transaction ledger so each balance can be reconciled against its deposits and transfers.
