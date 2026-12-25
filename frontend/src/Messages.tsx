// What ATLAS tells the user about limits and payments, and the Telegram chat it goes to.
import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './Account'
import './messages.css'

type Told = { message_id: string; body: string; channel: 'queued' | 'screen' | 'telegram'; created_at: string }
const BILL = 'ATLAS DEMO BILL' // the first line of a bill, as in backend/atlas/messages.py
export type Notice = { text: string; link?: { href: string; label: string } }

/** New messages, and short notices such as "Added to your cart", at the top of the screen for a few seconds.
 *  `check` changes whenever something happened that may have caused a message. */
export function Toasts({ check, notice }: { check: number; notice: Notice | null }) {
  const [shown, setShown] = useState<(Notice & { id: string; from?: string })[]>([])
  const seen = useRef<Set<string> | null>(null)
  const show = useCallback((toast: Notice & { id: string; from?: string }) => {
    setShown(list => [...list.filter(t => t.from).slice(-2), toast]) // a new notice replaces the last one
    window.setTimeout(() => setShown(list => list.filter(t => t.id !== toast.id)), toast.from ? 9000 : 4000)
  }, [])
  useEffect(() => {
    send<Told[]>('GET', '/messages').then(list => {
      const known = seen.current
      seen.current = new Set(list.map(m => m.message_id))
      if (known) list.filter(m => !known.has(m.message_id) && !m.body.startsWith(BILL)).reverse().forEach(m => show({ id: m.message_id, text: m.body, from: m.channel === 'screen' ? 'Message' : 'Sent to your Telegram' }))
    }).catch(() => undefined)
  }, [check, show])
  useEffect(() => { if (notice) show({ ...notice, id: `${Date.now()}` }) }, [notice, show])
  return <div className="toasts" role="status">{shown.filter(t => t.link?.href !== window.location.hash).map(t => <div className="toast" key={t.id}>
    {t.from && <b>{t.from}</b>}<p>{t.text}</p>{t.link && <a href={t.link.href}>{t.link.label}</a>}
    <button className="icon-button" type="button" aria-label="Dismiss" onClick={() => setShown(list => list.filter(x => x.id !== t.id))}>×</button>
  </div>)}</div>
}

export type BotLink = { bot: string | null; url: string | null; qr: string | null }

/** How to share a phone number with the bot, from the phone or from this computer. */
export function OpenBot({ link }: { link: BotLink }) {
  return <div className="open-bot">
    {link.qr && <img src={link.qr} alt="" width="132" height="132" />}
    <ol>
      <li>Scan this with your phone’s camera, or <a href={link.url ?? undefined} target="_blank" rel="noreferrer">open @{link.bot}</a>.</li>
      <li>Press <b>Start</b>.</li>
      <li>Press <b>Share my phone number</b>.</li>
    </ol>
  </div>
}

type Status = BotLink & { linked: boolean }

function Telegram() {
  const [status, setStatus] = useState<Status | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const check = useCallback(() => send<Status>('GET', '/telegram').then(now => { setStatus(now); if (now.linked) setWaiting(false) }).catch(() => undefined), [])
  useEffect(() => {
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [check])
  useEffect(() => { // until the number is shared with the bot
    if (!waiting) return
    const timer = window.setInterval(check, 3000)
    return () => window.clearInterval(timer)
  }, [waiting, check])
  const connect = () => { setError(''); send<Status>('POST', '/telegram/link').then(now => { setStatus(now); setWaiting(true) }).catch(e => setError(e.message)) }

  if (!status) return null
  return <div className="telegram">
    {status.linked ? <><p><b>Telegram is connected.</b> Login codes, payment messages and bills go there.</p>
      <button className="link" type="button" onClick={() => send('DELETE', '/telegram').then(check).catch(e => setError(e.message))}>Disconnect</button></>
      : waiting ? <OpenBot link={status} />
        : status.bot ? <><p>Get your payment messages and bills on Telegram.</p><button className="button" type="button" onClick={connect}>Connect Telegram</button></>
          : <p>ATLAS cannot reach your Telegram bot. Check the internet. If you never set one up, open <b>Connect Telegram</b> in the ATLAS folder on this laptop.</p>}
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
