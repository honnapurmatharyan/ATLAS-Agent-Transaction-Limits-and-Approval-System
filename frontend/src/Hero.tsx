// The opening of the home page: three saved products in display niches, and a box that opens the chat.
import { type FormEvent, useEffect, useState } from 'react'
import { type BrowseItem, largePhoto, productHash, tidy } from './Browse'

// Chosen by eye for clean photos in the page's colours. If a refresh drops one, the category's first
// product with a photo and price takes its place.
const NICHES = [
  { category: 'headphones', id: '0a996b64f5fa4aa402daac72', name: 'JBL Tune 770NC' },
  { category: 'watch', id: '871919de7242a35c643b1d7e', name: 'Sonata Poze' },
  { category: 'speaker', id: 'abf3541f87de44fd80ef50b1', name: 'Marshall Emberton III' },
]
type Shown = { category: string; name: string; item: BrowseItem }

export default function Hero({ api, onAsk }: { api: string; onAsk: (text: string) => void }) {
  const [shown, setShown] = useState<Shown[]>([])
  const [text, setText] = useState('')
  useEffect(() => {
    // Reads saved products only; it never starts a search.
    Promise.all(NICHES.map(async ({ category, id, name }): Promise<Shown | null> => {
      const response = await fetch(`${api}/browse/${category}?saved_only=true`)
      const items: BrowseItem[] = response.ok ? (await response.json()).items : []
      const chosen = items.find(i => i.item_id === id)
      const item = chosen ?? items.find(i => i.image_url && i.indicative_price_paise)
      return item ? { category, item, name: chosen ? name : tidy(item.name) } : null
    })).then(list => setShown(list.filter(s => s !== null))).catch(() => undefined)
  }, [api])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!text.trim()) return
    onAsk(text); setText('')
  }

  return <section className="hero">
    <div className="hero-words">
      <h1>Good things,<br />within your limit.</h1>
      <form onSubmit={submit}>
        <input aria-label="What are you looking for?" placeholder="What are you looking for?" value={text} maxLength={400} onChange={e => setText(e.target.value)} />
        <button type="submit">Find</button>
      </form>
    </div>
    <div className="niches">{shown.map(({ category, item, name }) => <a className="niche" key={item.item_id} href={productHash(category, item.item_id)}>
      <img src={largePhoto(item.image_url!)} alt="" referrerPolicy="no-referrer" />
      <span><b>{name}</b>{item.indicative_price_paise ? `₹${Math.round(item.indicative_price_paise / 100).toLocaleString('en-IN')}` : ''}</span>
    </a>)}</div>
  </section>
}
