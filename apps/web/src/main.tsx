import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App.tsx';
import './styles.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('missing #root element');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * The service worker is what receives push messages, so registration is not
 * optional here — without it, notifications never arrive.
 *
 * Updates are applied immediately rather than prompting: a stale worker would
 * keep handling pushes with old logic, and there is no unsaved state in this app
 * that a reload could lose.
 */
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    void updateSW(true);
  },
});
