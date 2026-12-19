import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import '@fontsource-variable/inter'
import './styles.css'
import './workspace.css'
import './v2.css'
import { readLibrary } from './integrated/archive'
import { initTheme } from './lib/theme'
import { hydrateAiConfig } from './lib/aiConfig'

initTheme()

// 从当前用户目录加载可选配置与本地训练记录。
Promise.allSettled([hydrateAiConfig(),readLibrary()]).then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
})
