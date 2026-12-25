// The opening of the home page: a view of the scene behind, and a search box that opens the chat.
import { type FormEvent, useState } from 'react'

export default function Hero({ onAsk }: { onAsk: (text: string) => void }) {
  const [text, setText] = useState('')
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!text.trim()) return
    onAsk(text); setText('')
  }
  return <section className="hero">
    <h1 className="unseen">Shop with ATLAS</h1>
    <form onSubmit={submit}>
      <input aria-label="What are you looking for?" placeholder="What are you looking for?" value={text} maxLength={400} onChange={e => setText(e.target.value)} />
      <button className="button" type="submit">Find</button>
    </form>
    <p className="promise">ATLAS finds it. You set the limit. Nothing is paid until you approve. <a href="#/about">All of it is demo money.</a></p>
  </section>
}
