import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Boundary } from './Boundary.tsx'
import { keepFocus } from './focus.ts'
import './style.css'

keepFocus()
createRoot(document.getElementById('root')!).render(<StrictMode><Boundary at=""><App /></Boundary></StrictMode>)
