// The cart: several products, paid for together. The backend keeps it and decides whether it can be paid.
import type { ReactNode } from 'react'
import { Photo, iconFor, productHash, tidy } from './Browse'

export type CartItem = { cart_item_id: string; category: string; item_id: string; name: string; seller: string; url: string | null; image_url: string | null; options: string; quantity: number; price_paise: number | null; price_typed: boolean }
export type CartData = { items: CartItem[]; count: number; total_paise: number }

const MOST = 5 // of one product, as in backend/atlas/cart.py
const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`

export default function Cart({ cart, payFrom, left, busy, error, onQuantity, onPay }: {
  cart: CartData | null
  /** The "Pay from" choice. */
  payFrom: ReactNode
  /** What the current limit still allows, or null when none is set. */
  left: number | null
  busy: boolean
  error: string
  onQuantity: (id: string, quantity: number) => void
  onPay: () => void
}) {
  if (!cart) return <section className="cart"><h1>Your cart</h1>{error && <p className="warning" role="alert">{error}</p>}</section>
  const gone = cart.items.some(i => i.price_paise === null)
  return <section className="cart">
    <h1>Your cart</h1>
    {cart.items.length === 0 ? <div className="cart-empty"><p>Nothing here yet.</p><a className="button" href="#/">Look around</a></div> : <div className="cart-body">
      <ul>{cart.items.map(item => {
        const name = tidy(item.name)
        return <li key={item.cart_item_id}>
          <Photo url={item.image_url} icon={iconFor(item.category)} />
          <div className="cart-what">
            <a href={productHash(item.category, item.item_id)}>{name}</a>
            <small>{item.seller}{item.options && `, ${item.options}`}</small>
            {item.price_paise === null ? <p className="warning">No longer available. Remove it to continue.</p>
              : <div className="stepper" role="group" aria-label={`Quantity of ${name}`}>
                <button type="button" aria-label="One less" disabled={busy || item.quantity === 1} onClick={() => onQuantity(item.cart_item_id, item.quantity - 1)}>−</button>
                <span>{item.quantity}</span>
                <button type="button" aria-label="One more" disabled={busy || item.quantity >= MOST} onClick={() => onQuantity(item.cart_item_id, item.quantity + 1)}>+</button>
              </div>}
          </div>
          <div className="cart-price">
            {item.price_paise !== null && <strong>{inr(item.price_paise * item.quantity)}</strong>}
            {item.price_paise !== null && item.quantity > 1 && <small>{inr(item.price_paise)} each</small>}
            <button className="link" type="button" aria-label={`Remove ${name}`} disabled={busy} onClick={() => onQuantity(item.cart_item_id, 0)}>Remove</button>
          </div>
        </li>
      })}</ul>
      <aside>
        <p>{cart.count} item{cart.count === 1 ? '' : 's'}</p>
        <p className="total">{inr(cart.total_paise)}</p>
        {payFrom}
        <p className="note">{left === null ? 'You approve a spending limit first.' : `${inr(left)} left in your limit.`}</p>
        <button className="button gold-button" type="button" disabled={busy || gone} onClick={onPay}>{busy ? 'Opening…' : 'Continue to payment'}</button>
        {error && <p className="warning" role="alert">{error}</p>}
      </aside>
    </div>}
  </section>
}
