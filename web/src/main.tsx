import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Boundary } from './ui/Boundary.tsx'
import { hosted } from './platform/hosted.ts'
import { keepFocus } from './ui/focus.ts'
import './style.css'

// 平台的浮動按鈕在右下角，樣式要讓開。
if (hosted) document.documentElement.toggleAttribute('data-hosted', true)

keepFocus()
createRoot(document.getElementById('root')!).render(<StrictMode><Boundary at=""><App /></Boundary></StrictMode>)
