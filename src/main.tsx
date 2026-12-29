import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import Root from './Root'
import './styles.css'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Suspense fallback={<div className="root-loading" role="status">Loading…</div>}>
      <Root />
    </Suspense>
  </StrictMode>,
)
