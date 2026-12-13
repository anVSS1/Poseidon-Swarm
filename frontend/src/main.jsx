import { createRoot } from 'react-dom/client'
import '@fontsource/b612/400.css'
import '@fontsource/b612/700.css'
import '@fontsource/noto-sans-arabic/arabic-400.css'
import '@fontsource/noto-sans-arabic/arabic-700.css'
import 'leaflet/dist/leaflet.css'
import './styles.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(<App />)
