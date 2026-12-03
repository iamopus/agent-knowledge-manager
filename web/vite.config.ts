import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';

export default defineConfig(({ command, mode }) => {
  // The API port comes from the shared .env in the repository root. Development only: loadEnv also
  // applies NODE_ENV=development, and the build would get the slow debug React.
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { PORT } = command === 'serve' ? loadEnv(mode, root, 'PORT') : {};

  return {
    plugins: [react()],
    resolve: {
      alias: {
        '@pkm/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': `http://127.0.0.1:${PORT || 3000}`,
      },
    },
  };
});
