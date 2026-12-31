import '@fontsource-variable/vazirmatn/index.css';
import '@fontsource/lalezar/arabic-400.css';
import './css/index.css';
// First, so that nothing is drawn in the wrong colors.
import './theme.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
// From the start: the browser offers the installation early, and only once.
import './install.ts';
import { isApp } from './native.ts';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Only in the built app: in development it would answer with files of yesterday.
// The app from the store has all of its files on the phone.
if (import.meta.env.PROD && !isApp && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // Without it the app works as before, only not without a network.
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
