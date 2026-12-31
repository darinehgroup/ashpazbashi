import '@fontsource-variable/vazirmatn/index.css';
import '@fontsource/lalezar/arabic-400.css';
import './css/index.css';
// First, so that nothing is drawn in the wrong colors.
import './theme.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { type Disk, openDisk } from './kitchen/disk.ts';
import { createKitchen, type Kitchen } from './kitchen/kitchen.ts';
import { isApp } from './native.ts';
import { startReminders } from './notify.ts';

const root = createRoot(document.getElementById('root')!);

function draw(kitchen: Kitchen, isKept: boolean) {
  root.render(
    <StrictMode>
      <App kitchen={kitchen} isKept={isKept} />
    </StrictMode>,
  );
}

async function start() {
  let disk: Disk;
  let kitchen: Kitchen;
  try {
    disk = await openDisk({
      onProblem: () => draw(kitchen, false),
      onOthers: () => void disk.read().then((tables) => kitchen.takeOver(tables)),
    });
    kitchen = createKitchen({ tables: await disk.read(), onChange: disk.write });
  } catch (error) {
    console.error(error);
    // As in a private window: everything works, until it is closed.
    kitchen = createKitchen();
    return draw(kitchen, false);
  }
  startReminders(kitchen);
  draw(kitchen, true);
}

void start();

// Only in the built pages: in development it would answer with files of yesterday.
// The app has all of its files on the phone.
if (import.meta.env.PROD && !isApp && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // Without it everything works as before, only not without a network.
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
