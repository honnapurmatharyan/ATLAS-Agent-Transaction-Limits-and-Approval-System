// The bar at the top of every page: the ATLAS name, a delivery place, the category menu, demo money, account, orders and cart.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'

type Page = 'about' | 'profile' | 'orders' | 'cart' | null
type Props = { name: string; /** Tells profiles in the same browser apart. */ profile: string; money: string | null; cartCount: number; page: Page; onMoney: () => void; children: ReactNode }

/** Two short lines, the second one bold. */
const Lines = ({ small, big }: { small: string; big: string }) => <span className="lines"><small>{small}</small><b>{big}</b></span>

/** The place is a note the person types. It stays in this browser: ATLAS does not look up where they are. */
function Place({ profile }: { profile: string }) {
  const key = `atlas-place-${profile}`
  const [place, setPlace] = useState(() => localStorage.getItem(key) ?? '')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    box.current!.querySelector('input')!.select()
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside) }
  }, [open])
  function close() { setOpen(false); box.current?.querySelector('button')?.focus() }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const typed = String(new FormData(event.currentTarget).get('place')).trim()
    if (typed) localStorage.setItem(key, typed); else localStorage.removeItem(key)
    setPlace(typed); close()
  }
  return <div className="bar-place" ref={box} onKeyDown={e => { if (e.key === 'Escape' && open) close() }}>
    <button className="bar-item" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.500c4.500-5 7-8.400 7-11.700a7 7 0 0 0-14 0c0 3.300 2.500 6.700 7 11.700ZM12 7.200a2.600 2.600 0 1 1 0 5.200 2.600 2.600 0 0 1 0-5.200Z" /></svg>
      <Lines small="Deliver to" big={place || 'Add a place'} />
    </button>
    {open && <form className="place-form" onSubmit={save}>
      <label>City and PIN code<input name="place" defaultValue={place} maxLength={40} autoComplete="off" /></label>
      <button className="button" type="submit">Save place</button>
    </form>}
  </div>
}

export default function Header({ name, profile, money, cartCount, page, onMoney, children }: Props) {
  const here = (name: Page) => page === name ? 'page' : undefined
  return <header className="bar">
    <a className="wordmark" href="#/about" aria-label="About ATLAS" aria-current={here('about')}>ATLAS</a>
    <Place key={profile} profile={profile} />
    {children}
    <button className="bar-item bar-money" type="button" onClick={onMoney}><Lines small="Demo money" big={money ?? 'Wallet'} /></button>
    <nav className="bar-links" aria-label="Your account">
      <a className="bar-item" href="#/profile" aria-current={here('profile')}><Lines small={`Hello, ${name.trim().split(/\s+/)[0]}`} big="Account" /></a>
      <a className="bar-item" href="#/orders" aria-current={here('orders')}><Lines small="Your" big="Orders" /></a>
      <a className="bar-item bar-cart" href="#/cart" aria-label={`Cart, ${cartCount} item${cartCount === 1 ? '' : 's'}`} aria-current={here('cart')}>
        <span className="basket"><svg viewBox="0 0 30 26" aria-hidden="true"><path d="M1.500 3.500h4l4 14.500h14.500L28 8M11.500 21.800a1.700 1.700 0 1 1 0 3.400 1.700 1.700 0 0 1 0-3.400ZM22 21.800a1.700 1.700 0 1 1 0 3.400 1.700 1.700 0 0 1 0-3.400Z" /></svg><i>{cartCount}</i></span><b>Cart</b>
      </a>
    </nav>
  </header>
}