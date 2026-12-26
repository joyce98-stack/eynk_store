import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../App'
import '../../frontend/css/style.css'

createRoot(document.getElementById('root')!).render(<StrictMode><App initialPage="distributor" /></StrictMode>)
