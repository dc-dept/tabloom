import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Boundary } from './Boundary.tsx'
import { hosted } from './hosted.ts'
import { keepFocus } from './focus.ts'
import './style.css'

// 平台的浮動按鈕在右下角，樣式要讓開。
if (hosted) document.documentElement.toggleAttribute('data-hosted', true)

keepFocus()
createRoot(document.getElementById('root')!).render(<StrictMode><Boundary at=""><App /></Boundary></StrictMode>)
