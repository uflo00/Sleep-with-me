import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type ResolvedConfig } from 'vite';

const PRECACHE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.wasm',
  '.woff2',
  '.svg',
  '.png',
  '.webp',
]);

async function collectAssetPaths(dir: string, outDir: string, basePrefix: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const urls: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      urls.push(...(await collectAssetPaths(fullPath, outDir, basePrefix)));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!PRECACHE_EXTENSIONS.has(ext)) continue;
      const relPosix = path.relative(outDir, fullPath).split(path.sep).join('/');
      urls.push(`${basePrefix}${relPosix}`);
    }
  }
  return urls;
}

export function swPrecachePlugin(): Plugin {
  let resolvedConfig: ResolvedConfig | null = null;

  return {
    name: 'sw-precache-assets',
    apply: 'build',
    configResolved(config) {
      resolvedConfig = config;
    },
    async closeBundle() {
      if (!resolvedConfig || resolvedConfig.build.ssr) return;

      const outDir = path.resolve(resolvedConfig.root, resolvedConfig.build.outDir);
      const swPath = path.join(outDir, 'sw.js');

      let swContent: string;
      try {
        swContent = await fs.readFile(swPath, 'utf8');
      } catch {
        return;
      }

      const rawBase = resolvedConfig.base;
      const basePrefix =
        rawBase && rawBase !== './'
          ? rawBase.endsWith('/')
            ? rawBase
            : `${rawBase}/`
          : '/';

      const assetUrls = (
        await collectAssetPaths(path.join(outDir, 'assets'), outDir, basePrefix)
      ).sort();

      const buildHash = crypto
        .createHash('sha256')
        .update(assetUrls.join('\n'))
        .digest('hex')
        .slice(0, 10);

      const hashMarker = "const BUILD_HASH = '';";
      const assetsMarker = 'const PRECACHE_ASSETS = [];';

      if (!swContent.includes(hashMarker) || !swContent.includes(assetsMarker)) {
        throw new Error(
          `swPrecachePlugin: expected ${hashMarker} and ${assetsMarker} markers in ${swPath}`
        );
      }

      const nextSw = swContent
        .replace(hashMarker, () => `const BUILD_HASH = '${buildHash}';`)
        .replace(
          assetsMarker,
          () => `const PRECACHE_ASSETS = ${JSON.stringify(assetUrls, null, 2)};`
        );

      await fs.writeFile(swPath, nextSw, 'utf8');
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const devFeeds =
    command === 'serve'
      ? {
          fullUrl: process.env.SWM_FULL_FEED_URL || env.SWM_FULL_FEED_URL || '',
          bonusUrl: process.env.SWM_BONUS_FEED_URL || env.SWM_BONUS_FEED_URL || '',
          storyUrl: process.env.SWM_STORY_FEED_URL || env.SWM_STORY_FEED_URL || '',
          allIntroAllNightUrl:
            process.env.SWM_ALLNIGHT_FEED_URL || env.SWM_ALLNIGHT_FEED_URL || '',
          snoreTrekUrl: process.env.SWM_SNORETREK_FEED_URL || env.SWM_SNORETREK_FEED_URL || '',
          gbboUrl: process.env.SWM_GBBO_FEED_URL || env.SWM_GBBO_FEED_URL || '',
        }
      : undefined;

  return {
    define: {
      __DEV_SWM_FEEDS__: JSON.stringify(devFeeds ?? null),
    },
    plugins: [react(), tailwindcss(), swPrecachePlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: process.env.HOST || env.HOST || '127.0.0.1',
      port: 3000,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
