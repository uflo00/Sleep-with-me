import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const devFeeds =
    command === 'serve'
      ? {
          fullUrl: process.env.SWM_FULL_FEED_URL || env.SWM_FULL_FEED_URL || '',
          bonusUrl: process.env.SWM_BONUS_FEED_URL || env.SWM_BONUS_FEED_URL || '',
          storyUrl: process.env.SWM_STORY_FEED_URL || env.SWM_STORY_FEED_URL || '',
        }
      : undefined;

  return {
    define: {
      __DEV_SWM_FEEDS__: JSON.stringify(devFeeds ?? null),
    },
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
