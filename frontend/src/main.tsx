import React from 'react'
import { createRoot } from 'react-dom/client'
import Gate from './Account'
import { Backdrop } from './Festive'
import './style.css'
import './festive.css'
import './keys.css'
import './pages.css'
import './phone.css'

// A phone's keyboard covers the bottom of the page without telling the CSS. These two values let the chat and the windows stay above it.
const view = window.visualViewport, root = document.documentElement
function measure() {
  const keys = view!.scale > 1.05 ? 0 : root.clientHeight - view!.height - view!.offsetTop
  if (keys > 100) { root.style.setProperty('--keys', `${keys}px`); root.style.setProperty('--seen', `${view!.height}px`); root.dataset.keys = '' }
  else { root.style.removeProperty('--keys'); root.style.removeProperty('--seen'); delete root.dataset.keys }
}
view?.addEventListener('resize', measure); view?.addEventListener('scroll', measure)

createRoot(document.getElementById('root')!).render(<React.StrictMode><Backdrop /><Gate /></React.StrictMode>)
