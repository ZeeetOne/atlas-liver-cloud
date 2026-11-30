import { lazy } from 'react'
import { Link, Route, Routes } from 'react-router-dom'
import Disclaimer from './components/Disclaimer'
import PausedBanner from './components/PausedBanner'
import JobPage from './pages/JobPage'
import UploadPage from './pages/UploadPage'

const DevViewerPage = import.meta.env.DEV ? lazy(() => import('./pages/DevViewerPage')) : null

export default function App() {
  return (
    <div className="app">
      <PausedBanner />
      <header className="header">
        <Link to="/">ATLAS Liver Segmentation</Link>
      </header>
      <main className="main">
        <Routes>
          <Route path="/" element={<UploadPage />} />
          <Route path="/jobs/:id" element={<JobPage />} />
          {DevViewerPage && <Route path="/dev/viewer" element={<DevViewerPage />} />}
          <Route path="*" element={<p>Halaman tidak ditemukan.</p>} />
        </Routes>
      </main>
      <Disclaimer />
    </div>
  )
}
