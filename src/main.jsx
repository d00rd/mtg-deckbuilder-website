import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import './ui.css'
import './utilities.css'

function renderApp() {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/card-image-cache-sw.js').catch((error) => {
    console.error('Failed to enable card image caching:', error)
  })
}

renderApp()
