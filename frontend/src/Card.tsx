// A demo bank account as a solid metal card. It leans towards the mouse, and can turn over to show its back.
import { type ReactNode, useEffect, useRef } from 'react'
import type { BankAccount } from './Account'
import { leaning } from './depth'

type Props = { account: BankAccount; holder: string; /** What pressing the front does, for screen readers. */ label: string; onPress: () => void; turned?: boolean; /** The back of the card. */ back?: ReactNode }

export default function Card({ account, holder, label, onPress, turned = false, back }: Props) {
  // Turning the card moves the keyboard to the side that now shows.
  const card = useRef<HTMLDivElement>(null), before = useRef(turned)
  useEffect(() => {
    if (before.current !== turned) card.current?.querySelector<HTMLElement>(turned ? '.metal-back button' : 'button.metal-face')?.focus({ preventScroll: true })
    before.current = turned
  }, [turned])
  return <div ref={card} className={`metal-card ${account.account_type}${turned ? ' turned' : ''}`} {...leaning(9)}>
    <div className="metal-body">
      <button className="metal-face" type="button" aria-label={label} onClick={onPress} inert={turned}>
        <span className="metal-top"><b>{account.bank_name}</b><small>Demo {account.account_type}</small></span>
        <span className="chip" aria-hidden="true" />
        <span className="metal-number">{account.account_number.replace(/(.{4})(?=.)/g, '$1 ')}</span>
        <span className="metal-end"><span>{holder}</span><i aria-hidden="true">ATLAS</i></span>
      </button>
      {back && <div className="metal-face metal-back" inert={!turned}>{back}</div>}
    </div>
  </div>
}