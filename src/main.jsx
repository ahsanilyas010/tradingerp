import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { startInstall } from './quick/install.js'
import { watch } from './lib/failures.js'
import { Catch, PageFailed } from './ui/Failure.jsx'

watch()
startInstall()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Catch part="page" instead={PageFailed}><App /></Catch>
  </React.StrictMode>,
)
