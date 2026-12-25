// What ATLAS tells the user about limits and payments, and the Telegram chat it goes to.
import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './Account'
import './messages.css'

type Told = { message_id: string; body: string; channel: 'queued' | 'screen' | 'telegram'; created_at: string }
const BILL = 'ATLAS DEMO BILL' // the first line of a bill, as in backend/atlas/messages.py
export type Notice = { text: string; link?: { href: string; label: string } }

/** Messages that could not go to Telegram, and short notices such as "Added to your cart", at the top of the screen for a few seconds.
 *  `check` changes whenever something happened that may have caused a message. */
export function Toasts({ check, notice }: { check: number; notice: Notice | null }) {
  const [shown, setShown] = useState<(Notice & { id: string; from?: string })[]>([])
  const seen = useRef<Set<string> | null>(null)
  const show = useCallback((toast: Notice & { id: string; from?: string }) => {
    setShown(list => [...list.filter(t => Boolean(t.from) !== Boolean(toast.from)), toast]) // one message and one notice at most
    window.setTimeout(() => setShown(list => list.filter(t => t.id !== toast.id)), toast.from ? 9000 : 4000)
  }, [])
  useEffect(() => {
    send<Told[]>('GET', '/messages').then(list => {
      const known = seen.current
      seen.current = new Set(list.map(m => m.message_id))
      const latest = known && list.find(m => m.channel === 'screen' && !known.has(m.message_id) && !m.body.startsWith(BILL))
      if (latest) show({ id: latest.message_id, text: latest.body, from: 'Message' })
    }).catch(() => undefined)
  }, [check, show])
  useEffect(() => { if (notice) show({ ...notice, id: `${Date.now()}` }) }, [notice, show])
  return <div className="toasts" role="status">{shown.filter(t => t.link?.href !== window.location.hash).map(t => <div className="toast" key={t.id}>
    {t.from && <b>{t.from}</b>}<p>{t.text}</p>{t.link && <a href={t.link.href}>{t.link.label}</a>}
    <button className="icon-button" type="button" aria-label="Dismiss" onClick={() => setShown(list => list.filter(x => x.id !== t.id))}>×</button>
  </div>)}</div>
}

type Person = { person_id: string; name: string; username: string | null }
type Status = { bot: string | null; linked: boolean; mine?: boolean; people: Person[] }

/** One chat gets everything. Anyone can write to a bot, so the person says which account is theirs. */
function Telegram() {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState('')
  const check = useCallback(() => send<Status>('GET', '/telegram').then(setStatus).catch(() => undefined), [])
  const looking = Boolean(status && status.bot && !status.linked)
  useEffect(() => { check() }, [check])
  useEffect(() => {
    if (!looking) return
    const timer = window.setInterval(check, 4000)
    return () => window.clearInterval(timer)
  }, [looking, check])
  const change = (method: string, path: string, body?: unknown) => { setError(''); send(method, path, body).catch(e => setError(e.message)).finally(check) }

  if (!status) return null
  return <div className="telegram">
    {status.linked ? <><p><b>Telegram is connected.</b> Login codes, payments, bills and order updates go there.</p>
      {status.mine ? <button className="link" type="button" onClick={() => change('DELETE', '/telegram')}>Disconnect</button> : <p className="note">Only the profile that connected it can disconnect it.</p>}</>
      : !status.bot ? <p>ATLAS cannot reach your Telegram bot. Check the internet.</p>
        : status.people.length ? <><p>Which one is you?</p><ul className="people">{status.people.map(p => <li key={p.person_id}><span><b>{p.name}</b>{p.username && <small>@{p.username}</small>}</span>
          <button className="button" type="button" onClick={() => change('POST', '/telegram/connect', { person_id: p.person_id })}>This is me</button></li>)}</ul></>
          : <p>Open <a href={`https://t.me/${status.bot}`} target="_blank" rel="noreferrer">@{status.bot}</a> in Telegram and press <b>Start</b>. Your name then shows up here.</p>}
    {error && <p className="warning" role="alert">{error}</p>}
  </div>
}

/** On the profile page. */
export default function Messages() {
  const [list, setList] = useState<Told[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => { send<Told[]>('GET', '/messages').then(setList).catch(() => undefined) }, [])
  return <>
    <h2>Messages</h2>
    <Telegram />
    {list.length > 0 && <ul className="told">{(all ? list : list.slice(0, 4)).map(m => <li key={m.message_id}>{m.body.startsWith(BILL) ? <details><summary>{m.body.split('\n')[1]}</summary><p>{m.body}</p></details> : <p>{m.body}</p>}
      <small>{new Date(m.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{m.channel === 'telegram' && ', sent to Telegram'}</small></li>)}</ul>}
    {!all && list.length > 4 && <button className="link" type="button" onClick={() => setAll(true)}>Show {list.length - 4} more</button>}
  </>
}
