import { lazy } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import Disclaimer from './components/Disclaimer'
import PausedBanner from './components/PausedBanner'
import ThemeToggle from './components/ThemeToggle'
import ArchitecturePage from './pages/ArchitecturePage'
import DatasetPage from './pages/DatasetPage'
import ExamplePage from './pages/ExamplePage'
import HomePage from './pages/HomePage'
import JobPage from './pages/JobPage'
import ModelPage from './pages/ModelPage'
import UploadPage from './pages/UploadPage'
import ScrollToHash from './ScrollToHash'

const DevViewerPage = import.meta.env.DEV ? lazy(() => import('./pages/DevViewerPage')) : null

export default function App() {
  const { pathname } = useLocation()
  // Job pages are the continuation of an upload, so Upload stays highlighted there.
  const onJob = pathname.startsWith('/jobs/')
  return (
    <div className="app">
      <ScrollToHash />
      <PausedBanner />
      <header className="header">
        <Link to="/" className="brand">
          ATLAS Liver Cloud
        </Link>
        <div className="header-end">
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>
              Home
            </NavLink>
            <NavLink
              to="/upload"
              className={({ isActive }) => (isActive || onJob ? 'active' : undefined)}
            >
              Upload
            </NavLink>
            <NavLink to="/example">Example</NavLink>
            <NavLink to="/dataset">Dataset</NavLink>
            <NavLink to="/model">Model</NavLink>
            <NavLink to="/architecture">Architecture</NavLink>
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <main className="main">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/jobs/:id" element={<JobPage />} />
          <Route path="/example" element={<ExamplePage />} />
          <Route path="/dataset" element={<DatasetPage />} />
          <Route path="/model" element={<ModelPage />} />
          <Route path="/architecture" element={<ArchitecturePage />} />
          {DevViewerPage && <Route path="/dev/viewer" element={<DevViewerPage />} />}
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
      <Disclaimer />
    </div>
  )
}
