// The top of every page, in three floating blocks: the ATLAS name with a delivery place, the category menu, and demo money,
// account, orders and cart.
import type { ReactNode } from 'react'

type Page = 'about' | 'money' | 'profile' | 'orders' | 'cart' | null
type Props = { name: string; /** The city and PIN code of the chosen address. */ place: string | null; onPlace: () => void; money: string | null; cartCount: number; page: Page; children: ReactNode }

/** Two short lines, the second one bold. */
const Lines = ({ small, big }: { small: string; big: string }) => <span className="lines"><small>{small}</small><b>{big}</b></span>

const ICONS = {
  money: 'M4 7.500h14.500a1.500 1.500 0 0 1 1.500 1.500v9a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18V6.500A1.500 1.500 0 0 1 5.500 5H16M16 13.500h.5',
  profile: 'M12 12.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.500 20.500c.8-4 3.800-5.500 7.500-5.500s6.700 1.500 7.500 5.500',
  orders: 'M6 3.500h12v17l-2.400-1.600-1.800 1.600-1.800-1.600-1.800 1.600-1.800-1.600L6 20.500zM9 8.500h6M9 12.500h6',
}

export default function Header({ name, place, onPlace, money, cartCount, page, children }: Props) {
  const link = (to: 'money' | 'profile' | 'orders', small: string, big: string) => <a className="bar-item" href={`#/${to}`} aria-current={page === to ? 'page' : undefined}>
    <svg className="bar-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[to]} /></svg><Lines small={small} big={big} /></a>
  return <header className="bar">
    <div className="block block-left">
      <a className="wordmark" href="#/about" aria-label="About ATLAS" aria-current={page === 'about' ? 'page' : undefined}>ATLAS</a>
      <button className="bar-item bar-place" type="button" aria-haspopup="dialog" onClick={onPlace}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.500c4.500-5 7-8.400 7-11.700a7 7 0 0 0-14 0c0 3.300 2.500 6.700 7 11.700ZM12 7.200a2.600 2.600 0 1 1 0 5.200 2.600 2.600 0 0 1 0-5.200Z" /></svg>
        <Lines small="Deliver to" big={place ?? 'Add address'} />
      </button>
    </div>
    {children}
    <nav className="block block-right" aria-label="Your account">
      {link('money', 'Demo money', money ?? 'Wallet')}
      {link('profile', `Hello, ${name.trim().split(/\s+/)[0]}`, 'Account')}
      {link('orders', 'Your', 'Orders')}
      <a className="bar-item bar-cart" href="#/cart" aria-label={`Cart, ${cartCount} item${cartCount === 1 ? '' : 's'}`} aria-current={page === 'cart' ? 'page' : undefined}>
        <span className="basket"><svg viewBox="0 0 30 26" aria-hidden="true"><path d="M1.500 3.500h4l4 14.500h14.500L28 8M11.500 21.800a1.700 1.700 0 1 1 0 3.400 1.700 1.700 0 0 1 0-3.400ZM22 21.800a1.700 1.700 0 1 1 0 3.400 1.700 1.700 0 0 1 0-3.400Z" /></svg><i key={cartCount}>{cartCount}</i></span><b>Cart</b>
      </a>
    </nav>
  </header>
}
