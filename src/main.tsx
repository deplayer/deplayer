import "./init"

import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'

// Dev-only profiler; a dynamic import keeps its ~290 KB out of production.
if (import.meta.env.DEV) {
  void import('react-scan').then(({ scan }) => scan({ enabled: true }))
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
