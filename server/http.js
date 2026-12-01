export class WalletError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const invalid = message => new WalletError(400, 'INVALID_REQUEST', message)
export const positiveInteger = value => Number.isSafeInteger(value) && value > 0

export function parseId(value) {
  const id = Number(value)
  if (!/^[1-9][0-9]*$/.test(value) || !positiveInteger(id)) throw invalid('Account ID must be a positive safe integer.')
  return id
}

export function parseAmount(value) {
  if (!positiveInteger(value)) throw invalid('Amount must be a positive safe integer in paise.')
  return value
}

export function parseKey(req) {
  const key = req.get('Idempotency-Key')
  if (key !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
    throw invalid('Idempotency-Key must contain 1–128 letters, digits, or . _ : - characters.')
  }
  return key
}

export function errorHandler(err, _req, res, next) {
  if (res.headersSent) return next(err)
  if (err instanceof WalletError) return res.status(err.status).json({ error: { code: err.code, message: err.message } })
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Invalid JSON.' } })
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request.' } })
  console.error(err)
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } })
}
