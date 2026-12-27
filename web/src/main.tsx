import { createRoot } from 'react-dom/client'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-500.css'
import App from './App'
import './base.css'
import './board.css'
import './detail.css'
import './mobile.css'

createRoot(document.getElementById('root')!).render(<App />)
