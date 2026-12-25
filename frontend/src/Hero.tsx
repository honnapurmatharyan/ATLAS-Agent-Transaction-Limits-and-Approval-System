// The opening of the home page. The snow scene is behind it; typing here opens the chat.
import { type FormEvent, useState } from 'react'

export default function Hero({ onAsk }: { onAsk: (text: string) => void }) {
  const [text, setText] = useState('')
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!text.trim()) return
    onAsk(text); setText('')
  }
  return <section className="hero">
    <h1>Unwrap<br />something good.</h1>
    <form onSubmit={submit}>
      <input aria-label="What are you looking for?" placeholder="What are you looking for?" value={text} maxLength={400} onChange={e => setText(e.target.value)} />
      <button type="submit">Find</button>
    </form>
  </section>
}
