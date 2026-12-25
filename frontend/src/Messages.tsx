// What ATLAS tells the user about limits and payments, and the Telegram chat it goes to.
import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './Account'

type Told = { message_id: string; body: string; channel: 'queued' | 'screen' | 'telegram'; created_at: string }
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
      if (known) list.filter(m => !known.has(m.message_id)).reverse().forEach(m => show({ id: m.message_id, text: m.body, from: m.channel === 'screen' ? 'Message' : 'Sent to your Telegram' }))
    }).catch(() => undefined)
  }, [check, show])
  useEffect(() => { if (notice) show({ ...notice, id: `${Date.now()}` }) }, [notice, show])
  return <div className="toasts" role="status">{shown.filter(t => t.link?.href !== window.location.hash).map(t => <div className="toast" key={t.id}>
    {t.from && <b>{t.from}</b>}<p>{t.text}</p>{t.link && <a href={t.link.href}>{t.link.label}</a>}
    <button className="icon-button" type="button" aria-label="Dismiss" onClick={() => setShown(list => list.filter(x => x.id !== t.id))}>×</button>
  </div>)}</div>
}

type Link = { bot: string; code: string; url: string }

function Telegram() {
  const [status, setStatus] = useState<{ bot: string | null; linked: boolean } | null>(null)
  const [link, setLink] = useState<Link | null>(null)
  const [error, setError] = useState('')
  const check = useCallback(() => send<{ bot: string | null; linked: boolean }>('GET', '/telegram').then(now => { setStatus(now); if (now.linked) setLink(null) }).catch(() => undefined), [])
  useEffect(() => {
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [check])
  useEffect(() => { // waiting for the code to reach the bot
    if (!link) return
    const timer = window.setInterval(check, 3000)
    return () => window.clearInterval(timer)
  }, [link, check])
  const connect = () => { setError(''); send<Link>('POST', '/telegram/link').then(setLink).catch(e => setError(e.message)) }

  if (!status) return null
  return <div className="telegram">
    {status.linked ? <><p><b>Telegram is connected.</b> Login codes and payment messages go to your phone.</p>
      <button className="link" type="button" onClick={() => send('DELETE', '/telegram').then(check).catch(e => setError(e.message))}>Disconnect</button></>
      : link ? <div role="status"><p>On your phone, open <b>@{link.bot}</b> in Telegram, press Start, and send this code:</p>
        <strong>{link.code}</strong>
        <p>Telegram on this laptop? <a href={link.url} target="_blank" rel="noreferrer">Open the bot here</a> and press Start. This page updates by itself.</p></div>
        : status.bot ? <><p>Get login codes and payment messages on your phone.</p><button className="button" type="button" onClick={connect}>Connect Telegram</button></>
          : <p>To get messages on your phone, first open <b>Connect Telegram</b> in the ATLAS folder on this laptop and paste your bot’s token there. Never paste it on a web page.</p>}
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
    {list.length > 0 && <ul className="told">{(all ? list : list.slice(0, 4)).map(m => <li key={m.message_id}><p>{m.body}</p>
      <small>{new Date(m.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{m.channel === 'telegram' && ', sent to Telegram'}</small></li>)}</ul>}
    {!all && list.length > 4 && <button className="link" type="button" onClick={() => setAll(true)}>Show {list.length - 4} more</button>}
  </>
}
