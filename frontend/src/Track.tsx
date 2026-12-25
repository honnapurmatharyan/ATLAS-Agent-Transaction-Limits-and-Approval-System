// Follows one order from the store to the door. The steps and their times come from the backend; nothing is really shipped.
import { type CSSProperties, useEffect, useState } from 'react'
import { send } from './Account'
import { Lines, Parcel } from './Address'
import { Photo, iconFor, tidy } from './Browse'
import { inr } from './depth'
import type { Purchase, Tracking } from './Orders'

const ICONS: Record<string, string> = {
  ordered: 'M6 3.500h12v17l-2.400-1.600-1.800 1.600-1.800-1.600-1.800 1.600-1.800-1.600L6 20.500zM9 8.500h6M9 12.500h6',
  packed: 'M4 8l8-4 8 4v8.500l-8 4-8-4zM4 8l8 4 8-4M12 12v8.500M8 6l8 4',
  shipped: 'M2.500 6.500h11v10h-11zM13.500 10h4l3.500 3.500v3h-7.500M6.500 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM17 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  out_for_delivery: 'M12 21.500c4.500-5 7-8.400 7-11.700a7 7 0 0 0-14 0c0 3.300 2.500 6.700 7 11.700ZM12 7.200a2.600 2.600 0 1 1 0 5.200 2.600 2.600 0 0 1 0-5.200Z',
  delivered: 'M4 11l8-7 8 7v9H4zM8.500 14l2.500 2.500 4.500-5',
}
const clock = (value: string) => new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

/** Where the order is at a moment: the last step reached, and how far along the whole way, from 0 to 1. */
export function whereIs(tracking: Tracking, now: number) {
  const times = tracking.steps.map(s => new Date(s.at).getTime()), last = times.length - 1
  const step = Math.max(0, times.filter(t => t <= now).length - 1)
  const between = step === last ? 0 : Math.min(1, Math.max(0, (now - times[step]) / (times[step + 1] - times[step])))
  return { step, along: (step + between) / last, delivered: step === last, left: Math.max(0, times[last] - now) }
}

export default function Track({ id }: { id: string }) {
  const [purchase, setPurchase] = useState<Purchase | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    send<Purchase[]>('GET', '/purchases').then(list => {
      const found = list.find(p => p.purchase_id === id)
      if (found?.tracking) setPurchase(found); else setError(found ? 'This order was placed before tracking was added.' : 'This order could not be found.')
    }).catch(e => setError(e.message))
  }, [id])
  const tracking = purchase?.tracking, where = tracking && whereIs(tracking, now), delivered = where?.delivered
  useEffect(() => {
    if (!tracking || delivered) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [tracking, delivered])

  if (error) return <section className="track"><h1 className="page-title">Track order</h1><div className="nothing"><p>{error}</p><a className="button" href="#/orders">See your orders</a></div></section>
  if (!purchase || !tracking || !where) return null
  const at = tracking.steps[where.step], minutes = Math.ceil(where.left / 60_000)
  return <section className="track">
    <a href="#/orders">Back to orders</a>
    <div className="track-head" role="status"><h1 className="page-title">{at.title}</h1><p>{at.detail}</p></div>
    <div className="route slab" style={{ '--along': where.along } as CSSProperties}>
      <div className="rail" aria-hidden="true"><i /></div>
      <div className="rider" aria-hidden="true"><Parcel /></div>
      <ol>{tracking.steps.map((s, n) => <li key={s.key} className={n <= where.step ? 'done' : undefined} aria-current={n === where.step ? 'step' : undefined}>
        <span className="station" aria-hidden="true"><svg viewBox="0 0 24 24"><path d={ICONS[s.key] ?? ICONS.ordered} /></svg></span>
        <b>{s.title}</b><small>{clock(s.at)}</small>
      </li>)}</ol>
    </div>
    <p className="track-note slab">{delivered ? 'This delivery was simulated. Nothing was shipped.' : `Arrives in about ${minutes} minute${minutes === 1 ? '' : 's'}. This delivery is simulated and sped up. Nothing is shipped.`}</p>
    <div className="track-more">
      {purchase.address && <div className="tag"><small>Deliver to</small><address><Lines of={purchase.address} /></address></div>}
      <div className="slab track-items">
        <ul>{purchase.items.map((item, n) => <li key={n}><Photo url={item.image_url} icon={iconFor(item.category)} /><span><b>{tidy(item.name)}</b><small>{item.quantity > 1 && `${item.quantity} pieces, `}{item.seller}</small></span><strong>{inr(item.price_paise * item.quantity)}</strong></li>)}</ul>
        <a className="see" href={`#/orders/${purchase.purchase_id}`}>See the bill</a>
      </div>
    </div>
  </section>
}