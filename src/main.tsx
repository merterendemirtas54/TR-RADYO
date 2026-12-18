import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

// Belt-and-suspenders: never leave #boot-splash covering the rendered app or ErrorBoundary
window.requestAnimationFrame(() => {
  const bootEl = document.getElementById('boot-splash');
  if (bootEl) bootEl.remove();
});

// Defer all service worker operations until after React has mounted so restricted WebViews can never block boot
window.setTimeout(() => {
  try {
    if (import.meta.env.PROD) {
      void import('virtual:pwa-register')
        .then(({ registerSW }) => {
          registerSW({ immediate: true });
        })
        .catch(() => {});
    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          for (const reg of regs) {
            void reg.unregister().catch(() => {});
          }
        })
        .catch(() => {});
      if (typeof caches !== 'undefined') {
        caches
          .keys()
          .then((keys) => {
            for (const key of keys) {
              if (key.includes('workbox') || key.includes('precache')) {
                void caches.delete(key).catch(() => {});
              }
            }
          })
          .catch(() => {});
      }
    }
  } catch {
    // ignore SecurityError in restricted WebViews / iframes
  }
}, 1200);
