import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const integer = new Intl.NumberFormat('en-IN')

function rupees(paise) {
  const amount = BigInt(paise)
  return `₹${integer.format(amount / 100n)}.${String(amount % 100n).padStart(2, '0')}`
}

async function request(path, body, key) {
  const response = await fetch('/api' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.error?.message || 'The request failed.')
    error.status = response.status
    throw error
  }
  return data
}

function WalletForm({ title, action, children, busy, disabled, onSubmit }) {
  return <form className="card" onSubmit={onSubmit}>
    <h2>{title}</h2>
    <fieldset disabled={busy || disabled}>
      {children}
      <button>{action}</button>
    </fieldset>
  </form>
}

function AccountSelect({ name, label, accounts }) {
  return <label>{label}
    <select name={name} required defaultValue="">
      <option value="" disabled>Choose an account</option>
      {accounts.map(account => <option key={account.id} value={account.id}>{account.name} (#{account.id})</option>)}
    </select>
  </label>
}

function Amount() {
  return <label>Amount (paise)<input name="amount" type="number" min="1" step="1" max={Number.MAX_SAFE_INTEGER} required/></label>
}

function App() {
  const [accounts, setAccounts] = useState([])
  const [busy, setBusy] = useState(true)
  const [feedback, setFeedback] = useState(null)
  const [retries, setRetries] = useState({})

  async function refresh() {
    setAccounts(await request('/accounts'))
  }

  useEffect(() => {
    refresh().catch(error => setFeedback({ error: true, text: error.message }))
      .finally(() => setBusy(false))
  }, [])

  function submit(toRequest, message) {
    return async event => {
      event.preventDefault()
      const form = event.currentTarget
      const fields = Object.fromEntries(new FormData(form))
      const [path, body, useKey] = toRequest(fields)
      const fingerprint = JSON.stringify([path, body])
      const key = useKey ? retries[fingerprint] ?? crypto.randomUUID() : undefined
      setBusy(true)
      setFeedback(null)
      try {
        await request(path, body, key)
      } catch (error) {
        if (key && (!error.status || error.status >= 500)) {
          setRetries(current => ({ ...current, [fingerprint]: key }))
          setFeedback({ error: true, text: 'Response unavailable. Submit the same values to retry.' })
        } else {
          setFeedback({ error: true, text: error.message })
        }
        setBusy(false)
        return
      }
      setRetries(current => {
        const next = { ...current }
        delete next[fingerprint]
        return next
      })
      form.reset()
      try {
        await refresh()
        setFeedback({ text: message })
      } catch {
        setFeedback({ error: true, text: message + ' Reload the page to refresh balances.' })
      } finally {
        setBusy(false)
      }
    }
  }

  return <main>
    <header>
      <h1>Paise Wallet</h1>
      <p>Create accounts and move demo funds. 100 paise = ₹1.</p>
    </header>
    <div className="feedback" role="status">
      {busy ? 'Working…' : <span className={feedback?.error ? 'error' : ''}>{feedback?.text}</span>}
    </div>
    <div className="layout">
      <section className="forms" aria-label="Wallet operations">
        <WalletForm title="Create account" action="Create account" busy={busy}
          onSubmit={submit(({ name }) => ['/accounts', { name }], 'Account created.')}>
          <label>Account name<input name="name" maxLength="100" required/></label>
        </WalletForm>
        <WalletForm title="Deposit" action="Deposit funds" busy={busy} disabled={!accounts.length}
          onSubmit={submit(({ id, amount }) => [`/accounts/${id}/deposit`, { amount: Number(amount) }, true], 'Deposit completed.')}>
          <AccountSelect name="id" label="Account" accounts={accounts}/>
          <Amount/>
        </WalletForm>
        <WalletForm title="Transfer" action="Send transfer" busy={busy} disabled={accounts.length < 2}
          onSubmit={submit(({ from, to, amount }) => ['/transfers', {
            fromAccountId: Number(from), toAccountId: Number(to), amount: Number(amount)
          }, true], 'Transfer completed.')}>
          <AccountSelect name="from" label="Sender" accounts={accounts}/>
          <AccountSelect name="to" label="Receiver" accounts={accounts}/>
          <Amount/>
        </WalletForm>
      </section>
      <aside className="card accounts">
        <h2>Account balances</h2>
        {!busy && !accounts.length && <p>Create an account to get started.</p>}
        {accounts.map(({ id, name, balance }) => <article key={id}>
          <p>{name} · #{id}</p>
          <strong>{rupees(balance)}</strong>
          <small>{integer.format(balance)} paise</small>
        </article>)}
      </aside>
    </div>
  </main>
}

createRoot(document.getElementById('root')).render(<App/>)
