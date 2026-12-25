// What ATLAS is and how its mandates work. Facts here must match docs/BACKEND_CONTRACT.md.
import { useState } from 'react'
import { type BankAccount, accountLabel } from './Account'

type Limit = { max_total_paise: number; max_per_transaction_paise: number; reserve_remaining_paise: number; approved_sellers: string[]; expires_at: string }
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`

/** The same rules the backend applies, on made-up numbers. It explains the rule; it never pays. */
function TryIt({ total, each, left }: { total: number; each: number; left: number }) {
  const most = Math.max(Math.round(total * 1.3), 100)
  const [price, setPrice] = useState(Math.round(Math.min(each, left) * .4))
  const [known, setKnown] = useState(true)
  const [expired, setExpired] = useState(false)
  const checks: [boolean, string][] = [
    [price <= each, `₹${price.toLocaleString('en-IN')} is ${price <= each ? 'within' : 'over'} the ₹${each.toLocaleString('en-IN')} allowed per item`],
    [price <= left, `The mandate has ₹${left.toLocaleString('en-IN')} left, which is ${price <= left ? 'enough' : 'not enough'}`],
    [known, known ? 'The store is on the approved list' : 'The store is not on the approved list'],
    [!expired, expired ? 'The mandate has run out' : 'The mandate is still valid'],
  ]
  const allowed = checks.every(([ok]) => ok)
  return <div className="try">
    <div className="try-set">
      <label>Price of the item: <b>₹{price.toLocaleString('en-IN')}</b><input type="range" min={0} max={most} step={Math.max(1, Math.round(most / 100))} value={price} onChange={e => setPrice(Number(e.target.value))} /></label>
      <label className="tick"><input type="checkbox" checked={known} onChange={e => setKnown(e.target.checked)} /> The store is approved</label>
      <label className="tick"><input type="checkbox" checked={expired} onChange={e => setExpired(e.target.checked)} /> The 30 days are over</label>
    </div>
    <div className={allowed ? 'verdict' : 'verdict no'} aria-live="polite">
      <strong>{allowed ? 'ATLAS asks you to approve' : 'ATLAS blocks it'}</strong>
      <ul>{checks.map(([ok, text]) => <li key={text} className={ok ? undefined : 'no'}>{text}</li>)}</ul>
    </div>
  </div>
}

export default function About({ limit, account }: { limit: Limit | null; account: BankAccount }) {
  const total = limit?.max_total_paise ?? account.limit_cap_paise, each = limit?.max_per_transaction_paise ?? account.limit_cap_paise / 2
  const stores = limit && [...new Set(limit.approved_sellers.map(s => s.replace(/^www\./, '')))]
  return <article className="about">
    <header>
      <h1>ATLAS finds it.<br />Only you can pay for it.</h1>
      <p>ATLAS is a shopping assistant for India with a safety lock on the money. It searches real stores and helps you choose. It can never spend anything outside the limits you set, and never without your approval.</p>
      <a className="button gold-button" href="#/">Start shopping</a>
    </header>

    <section>
      <h2>Why it exists</h2>
      <div className="columns">
        <p>AI assistants are starting to shop for people. That raises a hard question: how do you let software buy things without handing it your bank account? An assistant can misread you, pick the wrong product, or be fooled by a fake shop.</p>
        <p>ATLAS is a student project that tries one answer. The part that finds products and the part that decides about money are kept separate. The assistant may only suggest a purchase. A set of fixed rules, which no AI can change, decides whether that purchase is even allowed to reach you.</p>
      </div>
    </section>

    <section className="mandate">
      <div>
        <h2>What a mandate is</h2>
        <p>A mandate is permission you give in advance, with strict limits. If you have ever set up UPI Autopay for a phone bill or a subscription, you have already given one: you agreed to who may charge you, up to how much, and until when.</p>
        <p>ATLAS uses the same idea for shopping. In the shop it is called your <b>spending limit</b>. In the code and in payment systems it is called a mandate. They are the same thing.</p>
        <p>One thing is stricter here. With Autopay, small payments can go through by themselves. In ATLAS a mandate never pays on its own: you still approve each purchase.</p>
      </div>
      <figure className="letter">
        <figcaption>{limit ? 'Your mandate' : 'An example mandate'}</figcaption>
        <dl>
          <div><dt>Pay from</dt><dd>{accountLabel(account)}</dd></div>
          <div><dt>At most, in total</dt><dd>{rupees(total)}</dd></div>
          {limit && <div><dt>Left to spend</dt><dd>{rupees(limit.reserve_remaining_paise)}</dd></div>}
          <div><dt>At most, per item</dt><dd>{rupees(each)}</dd></div>
          <div><dt>Only at</dt><dd>{stores ? `${stores.slice(0, 4).join(', ')}${stores.length > 4 ? ` and ${stores.length - 4} more` : ''}` : 'the stores you approve'}</dd></div>
          <div><dt>Valid until</dt><dd>{limit ? new Date(limit.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '30 days from approval'}</dd></div>
        </dl>
      </figure>
      <ul className="rules">
        <li><b>Each bank account has its own.</b> A savings account can have a mandate of up to ₹10,000, and a current account up to ₹50,000. An account can have one active mandate at a time.</li>
        <li><b>The money is set aside.</b> When you approve a mandate, that amount is reserved in the account. Each purchase comes out of it.</li>
        <li><b>You can cancel it at any moment.</b> Whatever is unspent is released straight away, and nothing more can be bought with it.</li>
        <li><b>It ends by itself.</b> After 30 days it stops working and the rest is released.</li>
      </ul>
    </section>

    <section>
      <h2>Try the rules</h2>
      <p>Change the purchase and see what the mandate does. This only explains the rules; nothing is bought.</p>
      <TryIt key={limit?.reserve_remaining_paise} total={total / 100} each={each / 100} left={(limit?.reserve_remaining_paise ?? total) / 100} />
    </section>

    <section>
      <h2>What happens when you buy</h2>
      <ol className="steps">
        <li><b>You set a spending limit.</b> You see the amounts, the account and the stores before you approve.</li>
        <li><b>You find a product.</b> Browse a category, or tell the chat what you want, such as “black headphones under ₹2,000”.</li>
        <li><b>ATLAS makes a proposal.</b> This is only a suggestion. No money moves.</li>
        <li><b>The rules check it.</b> Amount, money left, expiry, store, type of product and your budget. If one fails, you are told which.</li>
        <li><b>You approve or decline.</b> ATLAS never skips this step.</li>
        <li><b>Everything is checked again.</b> At the moment you approve, in case something changed in between.</li>
        <li><b>It is paid once, and written down.</b> One proposal can never be charged twice.</li>
      </ol>
    </section>

    <section>
      <h2>Who is allowed to do what</h2>
      <div className="table"><table>
        <thead><tr><td /><th scope="col">The AI</th><th scope="col">The rules</th><th scope="col">You</th></tr></thead>
        <tbody>{([['Suggest a product', true, false, true], ['Set or change a mandate', false, false, true], ['Block a purchase', false, true, true], ['Approve a payment', false, false, true]] as const).map(([what, ...who]) =>
          <tr key={what}><th scope="row">{what}</th>{who.map((yes, i) => <td key={i} className={yes ? 'yes' : undefined}>{yes ? 'Yes' : 'No'}</td>)}</tr>)}</tbody>
      </table></div>
    </section>

    <section>
      <h2>How it protects you</h2>
      <div className="columns">
        <p><b>Fake shops are dropped.</b> Every seller is marked trusted, unknown or blocked from its web address. Look-alikes such as amaz0n-deals.in never reach you. Unknown shops come with a warning and need your clear permission.</p>
        <p><b>The record cannot be quietly changed.</b> Each limit, block and payment is written to a log in which every entry is sealed to the one before it. Editing or deleting an old entry breaks the chain, and ATLAS can detect it.</p>
      </div>
    </section>

    <section>
      <h2>What is real, and what is pretend</h2>
      <div className="columns real">
        <div><h3>Real</h3><ul><li>The products, photos and stores</li><li>The prices, as ATLAS last saw them. They can be out of date</li><li>The web search and the AI suggestions</li><li>The rules that allow or block a purchase</li></ul></div>
        <div><h3>Pretend</h3><ul><li>All the money. Every rupee in ATLAS is demo money</li><li>The bank accounts. The bank names are real, but the accounts are made up and linked to no bank</li><li>The payment. ATLAS is not connected to UPI</li><li>The order. Nothing is bought or delivered</li></ul></div>
      </div>
      <p>Never type a real account number, card or UPI PIN into ATLAS. It never asks for one. Logging in has no password yet, so ATLAS is only for demonstration on this computer.</p>
    </section>
  </article>
}
