// The demo money page: a deck of bank cards, a glass tube filled with the money in the chosen one, and everything that moved it.
import { useEffect, useMemo, useState } from 'react'
import { type BankAccount, accountLabel, send } from './Account'
import { tidy } from './Browse'
import Card from './Card'
import { inr, useCount } from './depth'
import type { Purchase } from './Orders'

export type Wallet = { bank_account_id: string; balance_paise: number; reserved_paise: number }
export type Entry = { entry_id: string; entry_type: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
type Props = { holder: string; accounts: BankAccount[]; payFrom: BankAccount; onPayFrom: (id: string) => void; wallet?: Wallet; /** Newest first. */ ledger: Entry[] }

const ICONS = { in: 'M12 4v14M6 12.500l6 6 6-6', out: 'M12 20V6M6 11.500l6-6 6 6', hold: 'M7 11V8a5 5 0 0 1 10 0v3M5.500 11h13v9h-13z', back: 'M8 5L4 9l4 4M4.500 9H15a5 5 0 0 1 0 10H9' }
const when = (value: string) => new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

function describe(e: Entry): { text: string; sign: string; icon: keyof typeof ICONS } {
  if (e.reserved_delta_paise > 0) return { text: 'Held for your spending limit', sign: '', icon: 'hold' }
  if (e.reserved_delta_paise < 0 && e.balance_delta_paise === 0) return { text: 'Freed from your spending limit', sign: '', icon: 'back' }
  if (e.balance_delta_paise < 0) return { text: 'Paid', sign: '−', icon: 'out' }
  return { text: e.entry_type === 'SIMULATED_INITIAL_CREDIT' ? 'Demo money added' : 'Received', sign: '+', icon: 'in' }
}

export default function Money({ holder, accounts, payFrom, onPayFrom, wallet, ledger }: Props) {
  const [looking, setLooking] = useState<number | null>(null)
  const [purchases, setPurchases] = useState<Purchase[]>([])
  useEffect(() => { send<Purchase[]>('GET', '/purchases').then(setPurchases).catch(() => undefined) }, [ledger.length])
  useEffect(() => setLooking(null), [payFrom.account_id])

  // The balance after each movement, worked out backwards from the money there is now.
  const history = useMemo(() => {
    let balance = wallet?.balance_paise ?? 0, held = wallet?.reserved_paise ?? 0
    return ledger.map(entry => { const after = { entry, balance, held }; balance -= entry.balance_delta_paise; held -= entry.reserved_delta_paise; return after })
  }, [ledger, wallet])
  const most = Math.max(1, wallet?.balance_paise ?? 0, ...history.map(h => h.balance))
  const state = looking === null ? null : history[looking]
  const balance = state?.balance ?? wallet?.balance_paise ?? 0, held = state?.held ?? wallet?.reserved_paise ?? 0
  const shown = useCount(balance), front = accounts.findIndex(a => a.account_id === payFrom.account_id)
  /** What a payment was for. A cart is paid product by product, so most payments match one product of an order. */
  function boughtWith(e: Entry): string {
    if (e.balance_delta_paise >= 0) return ''
    const at = new Date(e.created_at).getTime(), order = purchases.filter(p => p.bank_account_id === payFrom.account_id && Math.abs(new Date(p.paid_at).getTime() - at) < 5000)
    const item = order.flatMap(p => p.items).find(i => i.price_paise * i.quantity === e.amount_paise)
    return item ? ` for ${tidy(item.name)}` : ''
  }

  return <section className="money">
    <h1 className="page-title">Demo money</h1>
    <div className="money-top">
      <div className="deck" style={{ '--behind': Math.min(3, accounts.length - 1) } as React.CSSProperties}>{accounts.map((a, n) => {
        const place = (n - front + accounts.length) % accounts.length
        return <div key={a.account_id} className="deck-place" style={{ '--p': Math.min(place, 4), zIndex: 20 - place } as React.CSSProperties} hidden={place > 3}>
          <Card account={a} holder={holder} label={place ? `Show ${accountLabel(a)}` : `${accountLabel(a)}, shown`} onPress={() => onPayFrom(a.account_id)} />
        </div>
      })}</div>
      <div className="vault">
        <p className="vault-when" role="status">{state ? `After this, on ${when(state.entry.created_at)}` : `In ${accountLabel(payFrom)} now`}</p>
        <p className="vault-amount">{inr(shown)}</p>
        <div className="tube" role="img" aria-label={`${inr(balance - held)} free to use, ${inr(held)} held for your spending limit`}>
          <span className="tube-gold" style={{ width: `${(balance - held) / most * 100}%` }} />{held > 0 && <span className="tube-wine" style={{ width: `${held / most * 100}%` }} />}
        </div>
        <dl className="vault-parts"><div><dt><i className="dot-gold" />Free to use</dt><dd>{inr(balance - held)}</dd></div><div><dt><i className="dot-wine" />Held for your spending limit</dt><dd>{inr(held)}</dd></div></dl>
        <p className="note">Pretend money for trying ATLAS. It is not in any bank.</p>
        <a className="button quiet" href="#/profile">{held ? 'See your spending limit' : 'Set a spending limit'}</a>
      </div>
    </div>
    <h2>What moved your money</h2>
    <ol className="moves" onPointerLeave={() => setLooking(null)}>{history.map(({ entry, balance: after }, n) => {
      const { text, sign, icon } = describe(entry), title = text + boughtWith(entry)
      return <li key={entry.entry_id}><button className={`move ${icon}`} type="button" aria-pressed={looking === n} onPointerEnter={e => e.pointerType === 'mouse' && setLooking(n)} onFocus={() => setLooking(n)} onBlur={() => setLooking(null)} onClick={() => setLooking(n)}>
        <span className="coin" aria-hidden="true"><svg viewBox="0 0 24 24"><path d={ICONS[icon]} /></svg></span>
        <span className="move-what"><b>{title}</b><small>{when(entry.created_at)}</small></span>
        <span className="move-amount"><b>{sign}{inr(entry.amount_paise)}</b><small>{inr(after)} in the account</small></span>
      </button></li>
    })}</ol>
    {!history.length && <p className="note">Nothing has moved yet.</p>}
  </section>
}