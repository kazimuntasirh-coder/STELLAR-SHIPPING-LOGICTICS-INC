import type { Config } from '@netlify/server';
import { createApiApp } from '../../server/app';

// Netlify Server: runs the cashbook API (AI tools via Netlify AI Gateway + sample Excel).
// The React frontend is served as static files from dist/.
const app = createApiApp();
app.listen(Number(process.env.PORT) || 3000);

export const config: Config = {
  path: '/api/*',
};
