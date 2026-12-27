// The cart: several products, paid for together. The backend keeps it and decides whether it can be paid.
import { type ReactNode, useState } from 'react'
import { Photo, iconFor, productHash, tidy } from './Browse'
import { inr, useCount } from './depth'

export type CartItem = { cart_item_id: string; category: string; item_id: string; name: string; seller: string; url: string | null; image_url: string | null; options: string; quantity: number; price_paise: number | null; available: boolean }
export type CartData = { items: CartItem[]; count: number; total_paise: number }
type Props = {
  cart: CartData | null
  /** The "Pay from" choice. */
  payFrom: ReactNode
  /** What the current limit still allows, or null when none is set. */
  left: number | null
  busy: boolean
  error: string
  onQuantity: (id: string, quantity: number) => void
  onPay: () => void
}

const MOST = 5 // of one product, as in backend/atlas/cart.py

function Item({ item, busy, onQuantity }: { item: CartItem; busy: boolean; onQuantity: Props['onQuantity'] }) {
  const [leaving, setLeaving] = useState(false)
  const name = tidy(item.name), price = useCount((item.price_paise ?? 0) * item.quantity)
  function remove() { setLeaving(true); window.setTimeout(() => { onQuantity(item.cart_item_id, 0); setLeaving(false) }, 260) }
  return <li className={leaving ? 'cart-item leaving' : 'cart-item'}>
    <a className="cart-photo" href={productHash(item.category, item.item_id)} tabIndex={-1} aria-hidden="true"><Photo url={item.image_url} icon={iconFor(item.category)} /></a>
    <div className="cart-what">
      <a href={productHash(item.category, item.item_id)}>{name}</a>
      <small>{item.seller}{item.options && `, ${item.options}`}</small>
      {item.price_paise === null ? <p className="warning">{item.available ? 'ATLAS has no price for this, so it cannot pay for it.' : 'No longer available.'} Remove it to continue.</p>
        : <div className="stepper" role="group" aria-label={`Quantity of ${name}`}>
          <button className="icon-button" type="button" aria-label="One less" disabled={busy || item.quantity === 1} onClick={() => onQuantity(item.cart_item_id, item.quantity - 1)}>−</button>
          <span aria-live="polite"><i key={item.quantity}>{item.quantity}</i></span>
          <button className="icon-button" type="button" aria-label="One more" disabled={busy || item.quantity >= MOST} onClick={() => onQuantity(item.cart_item_id, item.quantity + 1)}>+</button>
        </div>}
    </div>
    <div className="cart-price">
      {item.price_paise !== null && <strong>{inr(price)}</strong>}
      {item.price_paise !== null && item.quantity > 1 && <small>{inr(item.price_paise)} each</small>}
      <button className="link" type="button" aria-label={`Remove ${name}`} disabled={busy || leaving} onClick={remove}>Remove</button>
    </div>
  </li>
}

export default function Cart({ cart, payFrom, left, busy, error, onQuantity, onPay }: Props) {
  const total = cart?.total_paise ?? 0, shown = useCount(total)
  if (!cart?.items.length) return <section className="cart"><h1 className="page-title">Your cart</h1>
    {error && <p className="warning" role="alert">{error}</p>}
    {cart && <div className="nothing"><p>Your cart is empty.</p><a className="button" href="#/">Look around</a></div>}</section>
  const gone = cart.items.some(i => i.price_paise === null), over = left === null ? 0 : Math.max(0, total - left)
  return <section className="cart">
    <h1 className="page-title">Your cart</h1>
    <div className="cart-body">
      <ul className="slab">{cart.items.map(item => <Item key={item.cart_item_id} item={item} busy={busy} onQuantity={onQuantity} />)}</ul>
      <aside className="slab">
        <p>{cart.count} item{cart.count === 1 ? '' : 's'}</p>
        <p className="total">{inr(shown)}</p>
        {left !== null && <div className={over ? 'tube over' : 'tube'} role="img" aria-label={`${inr(total)} of the ${inr(left)} left in your mandate`}><span className="tube-gold" style={{ width: `${left ? Math.min(100, total / left * 100) : 100}%` }} /></div>}
        <p className={over ? 'warning' : 'note'}>{left === null ? 'You approve a mandate first, your permission to spend up to a set amount.' : over ? `${inr(over)} more than the ${inr(left)} left in your mandate.` : `${inr(left - total)} of your mandate is left after this.`}</p>
        {payFrom}
        <button className="button" type="button" disabled={busy || gone} onClick={onPay}>{busy ? 'One moment…' : 'Continue to payment'}</button>
        {error && <p className="warning" role="alert">{error}</p>}
      </aside>
    </div>
  </section>
}