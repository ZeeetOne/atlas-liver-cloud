import { lazy } from 'react'
import { Link, NavLink, Route, Routes } from 'react-router-dom'
import Disclaimer from './components/Disclaimer'
import PausedBanner from './components/PausedBanner'
import ExamplePage from './pages/ExamplePage'
import JobPage from './pages/JobPage'
import ModelPage from './pages/ModelPage'
import UploadPage from './pages/UploadPage'

const DevViewerPage = import.meta.env.DEV ? lazy(() => import('./pages/DevViewerPage')) : null

export default function App() {
  return (
    <div className="app">
      <PausedBanner />
      <header className="header">
        <Link to="/" className="brand">
          ATLAS Liver Segmentation
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>
            Upload
          </NavLink>
          <NavLink to="/example">Example</NavLink>
          <NavLink to="/model">Model</NavLink>
        </nav>
      </header>
      <main className="main">
        <Routes>
          <Route path="/" element={<UploadPage />} />
          <Route path="/jobs/:id" element={<JobPage />} />
          <Route path="/example" element={<ExamplePage />} />
          <Route path="/model" element={<ModelPage />} />
          {DevViewerPage && <Route path="/dev/viewer" element={<DevViewerPage />} />}
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
      <Disclaimer />
    </div>
  )
}
