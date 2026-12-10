import { useEffect, useState } from 'react'

// The EDIN theme carries the EDIN logo in place of the university crest, and every other theme
// keeps the crest. The theme lives on <html data-edin>, so this follows that attribute.
export function useEdin() {
  const read = () => document.documentElement.hasAttribute('data-edin')
  const [edin, setEdin] = useState(read)
  useEffect(() => {
    const f = () => setEdin(read())
    f()
    const o = new MutationObserver(f)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-edin'] })
    return () => o.disconnect()
  }, [])
  return edin
}
