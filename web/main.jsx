import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const format = new Intl.NumberFormat('en-IN')
const amountField = ['amountPaise', 'Amount (paise)', 'number']

function WalletForm({ title, button, fields = [], request, onResult }) {
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [retry, setRetry] = useState(null)

  async function submit(event) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    for (const name of Object.keys(values)) values[name] = values[name].trim()
    if ('amountPaise' in values) values.amountPaise = Number(values.amountPaise)
    const [url, body] = request(values)
    const fingerprint = JSON.stringify([url, body])
    // Keep the key when a network or server error leaves the outcome uncertain.
    const key = retry?.fingerprint === fingerprint ? retry.key : crypto.randomUUID()
    setBusy(true)
    setFeedback(null)
    try {
      const response = await fetch(url, body === undefined ? {} : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(body)
      })
      const result = await response.json()
      setRetry(response.status >= 500 ? { fingerprint, key } : null)
      if (!response.ok) {
        setFeedback({ error: true, text: result.error.message })
      } else {
        onResult(result)
        setFeedback({ text: body === undefined ? 'Balance refreshed.' : 'Done.' })
      }
    } catch {
      setRetry({ fingerprint, key })
      setFeedback({ error: true, text: 'Response unavailable. Submit the same values to retry.' })
    } finally {
      setBusy(false)
    }
  }

  return <form onSubmit={submit} className="card">
    <h2>{title}</h2>
    {fields.map(([name, label, type = 'text']) => <label key={name}>
      {label}
      <input name={name} type={type} required disabled={busy}
        {...(type === 'number' ? { min: 1, max: Number.MAX_SAFE_INTEGER, step: 1 } : { spellCheck: false })}/>
    </label>)}
    <button disabled={busy}>{busy ? 'Working…' : button}</button>
    <div role="status" className={feedback?.error ? 'error feedback' : 'feedback'}>{feedback?.text}</div>
  </form>
}

const accountField = ['id', 'Account ID']
const accountPath = id => '/api/accounts/' + encodeURIComponent(id)

function App() {
  const [accounts, setAccounts] = useState({})
  function update(result) {
    const entries = result.from ? [result.from, result.to] : [result]
    setAccounts(current => ({ ...current, ...Object.fromEntries(entries.map(account => [account.id, account])) }))
  }

  return <main>
    <header>
      <p className="eyebrow">WALLET API DEMO</p>
      <h1>Paise Wallet</h1>
      <p>Create accounts and move demo funds. 100 paise = ₹1.</p>
    </header>
    <div className="layout">
      <section className="forms" aria-label="Wallet operations">
        <WalletForm title="Create account" button="Create account" request={() => ['/api/accounts', {}]} onResult={update}/>
        <WalletForm title="Check balance" button="Check balance" fields={[accountField]}
          request={({ id }) => [accountPath(id) + '/balance']} onResult={update}/>
        <WalletForm title="Deposit" button="Deposit funds" fields={[accountField, amountField]}
          request={({ id, amountPaise }) => [accountPath(id) + '/deposits', { amountPaise }]} onResult={update}/>
        <WalletForm title="Transfer" button="Send transfer"
          fields={[[ 'fromAccountId', 'From account ID' ], [ 'toAccountId', 'To account ID' ], amountField]}
          request={values => ['/api/transfers', values]} onResult={update}/>
      </section>
      <aside className="card accounts">
        <h2>Account balances</h2>
        {Object.keys(accounts).length === 0 && <p>Create an account or look up an existing one to see its balance here.</p>}
        {Object.values(accounts).map(({ id, balancePaise }) => <Account key={id} id={id} balancePaise={balancePaise}/>)}
      </aside>
    </div>
  </main>
}

function Account({ id, balancePaise }) {
  const [copyStatus, setCopyStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(id)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Select the ID to copy it.')
    }
  }
  return <article>
    <strong>{format.format(balancePaise)} <small>paise</small></strong>
    <code>{id}</code>
    <button className="copy" onClick={copy}>Copy ID</button>
    <span className="copy-status" role="status">{copyStatus}</span>
  </article>
}

createRoot(document.getElementById('root')).render(<App/>)
