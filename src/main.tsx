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
      let hadController =
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        Boolean(navigator.serviceWorker.controller);
      let refreshing = false;

      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController) {
            hadController = true;
            return;
          }
          if (refreshing) return;
          refreshing = true;
          window.location.reload();
        });
      }

      void import('virtual:pwa-register')
        .then(({ registerSW }) => {
          const updateSW = registerSW({
            immediate: true,
            onRegisteredSW(_swUrl, registration) {
              if (!registration) return;
              document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                  void registration.update().catch(() => {});
                }
              });
            },
            onNeedRefresh() {
              void updateSW(true);
            },
          });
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
