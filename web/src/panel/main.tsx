import '@fontsource-variable/vazirmatn/index.css';
import '@fontsource/lalezar/arabic-400.css';
import '../css/index.css';
import './panel.css';
import '../theme.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Panel } from './Panel.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
