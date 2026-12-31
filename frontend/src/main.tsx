import React from 'react'
import ReactDOM from 'react-dom/client'
import { createBrowserRouter, Link, RouterProvider } from 'react-router-dom'

import { App } from './App'
import './index.css'
import { Ingest } from './pages/Ingest'
import { JobProgress } from './pages/JobProgress'
import { Review } from './pages/Review'
import { Settings } from './pages/Settings'
import { History } from './pages/History'
import { Publishing } from './pages/Publishing'
import { Assistant } from './pages/Assistant'
import { Home } from './pages/Home'
import { SocialStudio } from './pages/SocialStudio'

const router = createBrowserRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <Home /> },
      { path: 'create', element: <Ingest /> },
      { path: 'jobs/:jobId', element: <JobProgress /> },
      { path: 'jobs/:jobId/clips', element: <Review /> },
      { path: 'settings', element: <Settings /> },
      { path: 'history', element: <History /> },
      { path: 'publishing', element: <Publishing /> },
      { path: 'social', element: <SocialStudio /> },
      { path: 'assistant', element: <Assistant /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
)

function NotFound() {
  return <section className="mx-auto max-w-xl py-24 text-center">
    <p className="eyebrow">404 · Route not found</p>
    <h1 className="mt-3 text-4xl font-bold tracking-tight">This frame is empty.</h1>
    <p className="mt-3 text-sm text-zinc-500">That page does not exist in this workspace. Use the main navigation to continue.</p>
    <Link to="/create" className="btn btn-primary mt-6">Back to Create</Link>
  </section>
}
