import { useEffect } from 'react';

export default function App() {
  useEffect(() => {
    window.location.replace('/pages/Controller.html');
  }, []);

  return (
    <div className="min-h-screen bg-[#081322] text-[#f8fafc] flex items-center justify-center p-6">
      <a
        href="/pages/Controller.html"
        className="px-5 py-3 rounded-lg border border-[#244066] bg-[#152b4a] text-white hover:bg-[#0369a1] hover:border-[#38bdf8] transition-colors"
      >
        Mở Controller
      </a>
    </div>
  );
}
