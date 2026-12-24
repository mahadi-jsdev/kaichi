import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/standard.css'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/playfair-display'
import '@fontsource-variable/caveat'
import '@fontsource/anton'
import '@fontsource/bebas-neue'
import '@fontsource/hind-siliguri/400.css'
import '@fontsource/hind-siliguri/700.css'
import './ui/style.css'
import { App } from './ui/App'

createRoot(document.getElementById('root')!).render(<App />)
