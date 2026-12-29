import { createRoot } from 'react-dom/client'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-500.css'
import Connection from './Connection'
import { initializeTheme } from './Theme'
import './base.css'
import './board.css'
import './detail.css'
import './mobile.css'
import './connect.css'
import './updates.css'
import './mission.css'
import './recap.css'
import './night.css'

initializeTheme()
createRoot(document.getElementById('root')!).render(<Connection />)
