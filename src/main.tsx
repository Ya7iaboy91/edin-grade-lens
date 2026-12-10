import { createRoot } from 'react-dom/client'
import App from './App'
import './fonts.css'
import './style.css'
import './motion.css'
import './themes.css'
import './edin.css'
import { initMotion } from './motion'
initMotion()
// One theme only: EDIN. The old per-session theme switch (light/ivory/dark/glass/reel)
// and its stored 'dmode' key are gone; a stale key is ignored and cleared.
try { localStorage.removeItem('dmode') } catch { /* ignore */ }
document.documentElement.dataset.edin = '1'
createRoot(document.getElementById('root')!).render(<App />)
