// zod, told not to try the faster way that writes code of its own: the content policy of the page stops that anyway,
// and the browser would complain each time.
import { z } from 'zod';

z.config({ jitless: true });

export { z };
