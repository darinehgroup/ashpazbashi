import { useEffect } from 'react';
import { replaceHash, useHash } from './hooks.ts';
import type { Kitchen } from './kitchen/kitchen.ts';
import { parseRoute, TAB_PATHS } from './route.ts';
import { Shell } from './screens/Shell.tsx';

export function App({ kitchen, isKept }: { kitchen: Kitchen; isKept: boolean }) {
  const route = parseRoute(useHash());
  // Unknown addresses mean the page of today; the address follows.
  useEffect(() => {
    if (route.name === 'today') replaceHash(TAB_PATHS.today);
  });
  return <Shell route={route} kitchen={kitchen} isKept={isKept} />;
}
