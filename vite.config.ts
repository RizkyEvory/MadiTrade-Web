import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies unbundled static assets & deploy files into dist/
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const pairs: Array<[string, string]> = [
            ['src/assets', 'src/assets'],
            ['assets', 'assets'],
            ['css', 'css'],
            ['js', 'js'],
            ['api', 'api'],
            ['tests', 'tests'],
            ['manifest.webmanifest', 'manifest.webmanifest'],
            ['sw.js', 'sw.js'],
            ['.htaccess', '.htaccess'],
            ['README-DEPLOY.md', 'README-DEPLOY.md'],
          ];
          for (const [srcRel, dstRel] of pairs) {
            const srcPath = path.resolve(__dirname, srcRel);
            const dstPath = path.resolve(distDir, dstRel);
            if (fs.existsSync(distDir) && fs.existsSync(srcPath)) {
              fs.cpSync(srcPath, dstPath, {recursive: true, force: true});
            }
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
