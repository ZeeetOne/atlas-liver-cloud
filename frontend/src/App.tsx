import { Link, Route, Routes } from 'react-router-dom'
import Disclaimer from './components/Disclaimer'
import PausedBanner from './components/PausedBanner'
import JobPage from './pages/JobPage'
import UploadPage from './pages/UploadPage'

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
          <Route path="*" element={<p>Halaman tidak ditemukan.</p>} />
        </Routes>
      </main>
      <Disclaimer />
    </div>
  )
}
