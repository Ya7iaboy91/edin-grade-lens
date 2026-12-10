import { createRoot } from 'react-dom/client'
import App from './App'
import './fonts.css'
import './style.css'
import './motion.css'
import './themes.css'
import './dark.css'
import './ivory.css'
import './reel.css'
import './edin.css'
import './picker.css'
import './glassy.css'
import { initMotion } from './motion'
initMotion()
// theme choice: 'light' (default, the live look), 'ivory', 'edin', or 'dark' ('dark-b' kept for old sessions)
try {
  const m = localStorage.getItem('dmode')
  if (m === 'dark' || m === 'dark-b') { document.documentElement.dataset.mode = 'dark'; if (m === 'dark-b') document.documentElement.dataset.dk = 'b' }
  else if (m === 'ivory') document.documentElement.dataset.ivory = '1'
  else if (m === 'edin') document.documentElement.dataset.edin = '1'
  else if (m === 'glass') { document.documentElement.dataset.reel = '1'; document.documentElement.dataset.glass = '1' }
  else if (m === 'default') { /* the old gold theme, kept as an explicit choice */ }
  else document.documentElement.dataset.reel = '1'
} catch { /* ignore */ }
createRoot(document.getElementById('root')!).render(<App />)
