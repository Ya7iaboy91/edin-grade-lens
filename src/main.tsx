import { createRoot } from 'react-dom/client'
import App from './App'
import './fonts.css'
import './style.css'
import './motion.css'
import './themes.css'
import './edin.css'
import './reel.css'
import './picker.css'
import './lensfix.css'
import './tabs.css'
import { initMotion } from './motion'
initMotion()
// Two themes, the user's choice from the gear menu: EDIN (the default, navy) and Coral (the reel's
// palette). The choice is stored in the same 'dmode' key the old switch used, and each theme is one
// html attribute: data-edin for EDIN, data-reel for Coral. Nothing else is applied on top.
function applyTheme(choice: string | null) {
  const d = document.documentElement.dataset
  delete d.edin; delete d.reel
  if (choice === 'reel') d.reel = '1'
  else d.edin = '1'
}
let storedTheme: string | null = null
try { storedTheme = localStorage.getItem('dmode') } catch { /* ignore */ }
applyTheme(storedTheme)
export { applyTheme }
createRoot(document.getElementById('root')!).render(<App />)
