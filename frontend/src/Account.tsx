// Logging in, the first bank account, and the profile page. Nothing of ATLAS is shown before login.
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import App from './App'
import Card from './Card'
import { leaning } from './depth'
import Messages, { type BotLink, OpenBot } from './Messages'
import './shop.css'
import Select from './Select'

export type BankAccount = { account_id: string; bank_name: string; account_type: 'savings' | 'current'; account_number: string; ifsc: string; limit_cap_paise: number }
export type Me = { full_name: string; phone: string; created_at: string; bank_accounts: BankAccount[] }
export type Account = { me: Me; reload: () => Promise<void>; logOut: () => Promise<void> }

const API = '/api'
type LoginStep = 'connect' | 'code' | 'failed' | 'ended'
type LoginCode = BotLink & { challenge: string; resend_in: number; step: LoginStep }
type Bank = { name: string; group: string; also: string }
const NOT_RUNNING = 'ATLAS is not running. Start it, then try again.'

/** Sends a request and returns its answer, or throws an error whose message can be shown as it is. */
export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error(NOT_RUNNING) })
  const data = await response.json().catch(() => ({}))
  if (response.ok) return data
  const detail = Array.isArray(data.detail) ? String(data.detail[0]?.msg ?? '').replace(/^Value error, /, '') : data.detail
  throw new Error(detail || 'Something went wrong. Try again.')
}

/** Runs a form's request, keeping its button disabled and its error on screen. */
function useSend() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(work: () => Promise<void>) {
    setBusy(true); setError('')
    try { await work() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return { busy, error, run }
}

export default function Gate() {
  const [me, setMe] = useState<Me | null>(null)
  const [state, setState] = useState<'loading' | 'out' | 'setup' | 'in' | 'offline'>('loading')

  const enter = useCallback((next: Me) => {
    setMe(next)
    // The first page after logging in is adding a bank account. It stays until the user continues.
    setState(before => next.bank_accounts.length === 0 || before === 'setup' ? 'setup' : 'in')
  }, [])
  const reload = useCallback(async () => {
    const response = await fetch(`${API}/me`).catch(() => null)
    if (response?.ok) enter(await response.json())
    else if (response?.status === 401) { setMe(null); setState('out') }
    else setState(before => before === 'loading' ? 'offline' : before)
  }, [enter])
  useEffect(() => {
    reload()
    window.addEventListener('focus', reload) // the login may have ended, or changed in another tab
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  async function logOut() {
    await fetch(`${API}/auth/logout`, { method: 'POST' }).catch(() => undefined)
    window.location.hash = '#/'
    await reload()
  }

  if (state === 'offline') return <Room><h1>ATLAS is not running</h1><button className="button gold-button" type="button" onClick={reload}>Try again</button></Room>
  if (state === 'out') return <Login onIn={enter} />
  if (!me) return null
  if (state === 'setup') return <FirstBank me={me} reload={reload} logOut={logOut} onDone={() => setState('in')} />
  return <App key={me.phone} account={{ me, reload, logOut }} />
}

function Room({ children }: { children: ReactNode }) {
  return <main className="room"><div className="arch"><p className="wordmark">ATLAS</p>{children}</div></main>
}

function Login({ onIn }: { onIn: (me: Me) => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [sent, setSent] = useState<LoginCode | null>(null)
  const [code, setCode] = useState('')
  const [wait, setWait] = useState(0)
  const { busy, error, run } = useSend()
  useEffect(() => {
    if (wait <= 0) return
    const timer = window.setTimeout(() => setWait(wait - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [wait])
  useEffect(() => { // until the number is shared with the bot
    if (sent?.step !== 'connect') return
    const { challenge } = sent
    const timer = window.setInterval(() => {
      send<{ step: LoginStep }>('POST', '/auth/code/status', { challenge })
        .then(({ step }) => setSent(now => now?.challenge === challenge && now.step === 'connect' && step !== 'connect' ? { ...now, step } : now)).catch(() => undefined)
    }, 2500)
    return () => window.clearInterval(timer)
  }, [sent])
  const askForCode = () => run(async () => {
    const next = await send<LoginCode>('POST', '/auth/code', { full_name: name, phone })
    setSent(next); setCode(''); setWait(next.resend_in)
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!sent) askForCode()
    else run(async () => onIn(await send<Me>('POST', '/auth/login', { challenge: sent.challenge, code })))
  }
  const again = <div className="code-links"><button className="link" type="button" disabled={busy || wait > 0} onClick={askForCode}>{wait > 0 ? `New code in ${wait} s` : 'Send a new code'}</button><button className="link" type="button" onClick={() => setSent(null)}>Change number</button></div>
  if (sent?.step === 'connect') return <Room>
    <h1>Connect Telegram</h1>
    <OpenBot link={sent} />
    <p className="small" role="status">Your code then comes to that chat. You do this once.</p>
    {error && <p className="warning" role="alert">{error}</p>}
    <button className="link" type="button" onClick={() => setSent(null)}>Change number</button>
  </Room>
  if (sent) return <Room>
    <h1>Enter your code</h1>
    {sent.step === 'code' && <p className="small" role="status">We sent a 6-digit code to the Telegram account of +91 {phone}.</p>}
    {sent.step === 'failed' && <p className="warning" role="alert">Telegram could not be reached, so no code was sent. Check the internet and send a new code.</p>}
    {sent.step === 'ended' && <p className="warning" role="alert">That took too long. Send a new code.</p>}
    <form className="fields" onSubmit={submit}>
      <label>Login code<input key={sent.challenge} className="code-input" autoFocus required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label>
      {error && <p className="warning" role="alert">{error}</p>}
      <button className="button gold-button" type="submit" disabled={busy || code.length !== 6}>{busy ? 'Opening…' : 'Log in'}</button>
      {again}
    </form>
    {sent.step === 'failed' && <p className="small">Is this your laptop? Open <b>ATLAS login help</b> in the ATLAS folder to get a code.</p>}
  </Room>
  return <Room>
    <h1>Log in</h1>
    <form className="fields" onSubmit={submit}>
      <label>Name<input autoFocus required maxLength={80} autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Phone number<span className="phone"><i>+91</i><input required type="tel" inputMode="numeric" maxLength={16} autoComplete="tel-national" value={phone} onChange={e => setPhone(e.target.value)} /></span></label>
      {error && <p className="warning" role="alert">{error}</p>}
      <button className="button gold-button" type="submit" disabled={busy}>{busy ? 'One moment…' : 'Get a code'}</button>
    </form>
    <p className="small">Use the number of your Telegram account. A new number starts a new profile.</p>
  </Room>
}

/** A long list of real bank names to search. Only the name is used; the account itself is made up. */
function BankPicker({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const [banks, setBanks] = useState<Bank[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { send<Bank[]>('GET', '/banks').then(setBanks).catch(e => setError(e.message)) }, [])
  const groups = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean)
    const found = new Map<string, Bank[]>()
    for (const bank of banks) {
      const known = `${bank.name} ${bank.also} ${bank.group}`.toLowerCase()
      if (words.every(w => known.includes(w))) found.set(bank.group, [...(found.get(bank.group) ?? []), bank])
    }
    return [...found]
  }, [banks, text])
  return <fieldset className="bank-picker"><legend>Bank{value && <b>{value}</b>}</legend>
    <input type="search" aria-label="Search banks" placeholder="Search, for example SBI" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
    <div className="bank-list">{groups.map(([group, list]) => <div key={group}><p>{group}</p>{list.map(b => <label key={b.name}><input type="radio" name="bank" checked={value === b.name} onChange={() => onChange(b.name)} />{b.name}</label>)}</div>)}
      {banks.length > 0 && !groups.length && <p>No bank matches “{text}”.</p>}
      {error && <p className="warning" role="alert">{error}</p>}</div>
  </fieldset>
}

function BankForm({ holder, onAdded, onCancel }: { holder: string; onAdded: () => Promise<void>; onCancel?: () => void }) {
  const [bank, setBank] = useState('')
  const [type, setType] = useState('savings')
  const { busy, error, run } = useSend()
  function submit(event: FormEvent) {
    event.preventDefault()
    run(async () => { await send('POST', '/bank-accounts', { bank_name: bank, account_type: type }); await onAdded() })
  }
  return <form className="fields bank-form" onSubmit={submit}>
    <BankPicker value={bank} onChange={setBank} />
    <fieldset><legend>Account type</legend><div className="choices">{[['savings', 'Savings', '₹10,000'], ['current', 'Current', '₹50,000']].map(([key, label, most]) => <label key={key}><input type="radio" name="type" checked={type === key} onChange={() => setType(key)} /><span>{label}<small>Limit up to {most}</small></span></label>)}</div></fieldset>
    <dl className="made-up"><div><dt>Account holder</dt><dd>{holder}</dd></div><div><dt>Account number and IFSC</dt><dd>Made up by ATLAS</dd></div></dl>
    {error && <p className="warning" role="alert">{error}</p>}
    <div className="chat-row"><button className="button" type="submit" disabled={busy || !bank}>{busy ? 'Adding…' : 'Add account'}</button>{onCancel && <button className="link" type="button" onClick={onCancel}>Cancel</button>}</div>
  </form>
}

export const accountLabel = (account: BankAccount) => `${account.bank_name} ··${account.account_number.slice(-4)}`

/** Which bank account to pay from. Each has its own demo money and spending limit. */
export function PayFrom({ accounts, value, onChange }: { accounts: BankAccount[]; value: string; onChange: (id: string) => void }) {
  return <Select className="pay-from" label="Pay from" value={value} onChange={onChange} options={accounts.map(a => [a.account_id, `${accountLabel(a)}, ${a.account_type}`])} />
}

/** A card that turns over when pressed. Its back has the details, and the way to remove the account. */
function BankCard({ account, holder, onRemove }: { account: BankAccount; holder: string; onRemove?: () => void }) {
  const [turned, setTurned] = useState(false)
  return <li><Card account={account} holder={holder} label={`${accountLabel(account)}, turn over`} turned={turned} onPress={() => setTurned(true)} back={<>
    <span className="stripe" aria-hidden="true" />
    <dl><div><dt>IFSC</dt><dd>{account.ifsc}</dd></div><div><dt>Spending limit up to</dt><dd>₹{(account.limit_cap_paise / 100).toLocaleString('en-IN')}</dd></div></dl>
    <div className="chat-row"><button className="link" type="button" onClick={() => setTurned(false)}>Turn back</button>
      {onRemove && <button className="link" type="button" aria-label={`Remove ${account.bank_name} account ending ${account.account_number.slice(-4)}`} onClick={onRemove}>Remove</button>}</div>
  </>} /></li>
}

const PRETEND = 'Demo accounts with made-up numbers, not linked to any bank. Never enter real bank details in ATLAS.'

function FirstBank({ me, reload, logOut, onDone }: Account & { onDone: () => void }) {
  const [adding, setAdding] = useState(me.bank_accounts.length === 0)
  return <>
    <header className="bar"><span className="block block-left"><span className="wordmark">ATLAS</span></span><button className="link" type="button" onClick={logOut}>Log out</button></header>
    <main className="page account">
      <h1>{me.bank_accounts.length ? 'Your bank accounts' : 'Add a bank account'}</h1>
      <p className="note">{PRETEND}</p>
      {me.bank_accounts.length > 0 && <ul className="bank-cards">{me.bank_accounts.map(a => <BankCard key={a.account_id} account={a} holder={me.full_name} />)}</ul>}
      {adding ? <BankForm holder={me.full_name} onAdded={async () => { await reload(); setAdding(false) }} onCancel={me.bank_accounts.length ? () => setAdding(false) : undefined} />
        : <div className="chat-row"><button className="button" type="button" onClick={onDone}>Continue to ATLAS</button><button className="link" type="button" onClick={() => setAdding(true)}>Add another</button></div>}
    </main>
  </>
}

export function ProfilePage({ me, reload, logOut, limit }: Account & { limit?: ReactNode }) {
  const [name, setName] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { busy, error, run } = useSend()
  function rename(event: FormEvent) {
    event.preventDefault()
    run(async () => { await send('PUT', '/me', { full_name: name }); await reload(); setName(null) })
  }
  return <section className="account">
    <div className="account-head slab">
      <span className="seal" aria-hidden="true" {...leaning(16)}><i>{[...me.full_name][0].toUpperCase()}</i></span>
      <div>
        {name === null ? <h1>{me.full_name}</h1> : <form className="fields rename" onSubmit={rename}>
          <label>Name<input autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
          <button className="button" type="submit" disabled={busy}>Save</button><button className="link" type="button" onClick={() => setName(null)}>Cancel</button>
        </form>}
        <p className="note">+91 {me.phone.slice(0, 5)} {me.phone.slice(5)}, with ATLAS since {new Date(me.created_at).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</p>
      </div>
      <div className="chat-row">{name === null && <button className="link" type="button" onClick={() => setName(me.full_name)}>Change name</button>}<button className="link" type="button" onClick={logOut}>Log out</button></div>
    </div>
    {limit && <><h2>Spending limit</h2>{limit}</>}
    <h2>Bank accounts</h2>
    <p className="note">{PRETEND}</p>
    <ul className="bank-cards">{me.bank_accounts.map(a => <BankCard key={a.account_id} account={a} holder={me.full_name}
      onRemove={me.bank_accounts.length > 1 ? () => window.confirm(`Remove ${accountLabel(a)}? Its demo money and spending limit go with it.`) && run(async () => { await send('DELETE', `/bank-accounts/${a.account_id}`); await reload() }) : undefined} />)}</ul>
    {error && <p className="warning" role="alert">{error}</p>}
    {adding ? <BankForm holder={me.full_name} onAdded={async () => { await reload(); setAdding(false) }} onCancel={() => setAdding(false)} />
      : <button className="button" type="button" onClick={() => setAdding(true)}>Add a bank account</button>}
    <Messages />
  </section>
}
