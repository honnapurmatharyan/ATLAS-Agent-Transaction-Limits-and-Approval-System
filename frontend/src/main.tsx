import React from 'react'
import { createRoot } from 'react-dom/client'
import Gate from './Account'
import { Backdrop } from './Festive'
import './style.css'
import './festive.css'
import './keys.css'
import './pages.css'

createRoot(document.getElementById('root')!).render(<React.StrictMode><Backdrop /><Gate /></React.StrictMode>)
