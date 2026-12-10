const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
(async () => {
  const local = createRequire(path.join(process.cwd(), 'package.json'));
  const { createServer, loadConfigFromFile, mergeConfig } = await import(pathToFileURL(local.resolve('vite')).href);
  const mode = process.env.FACTORY_PREVIEW_MODE || 'development';
  const loaded = await loadConfigFromFile({ command: 'serve', mode, isSsrBuild: false, isPreview: false }, undefined, process.cwd());
  const config = loaded?.config || {};
  const proxy = { ...config.server?.proxy };
  const backend = process.env.FACTORY_PREVIEW_BACKEND;
  if (backend) {
    for (const [key, value] of Object.entries(proxy)) {
      const target = typeof value === 'string' ? value : value?.target;
      if (target && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/.test(target)) {
        proxy[key] = typeof value === 'string' ? backend : { ...value, target: backend };
      }
    }
    if (!proxy['/api']) proxy['/api'] = { target: backend, changeOrigin: true };
  }
  const server = await createServer(mergeConfig(config, {
    configFile: false, root: process.cwd(), mode, clearScreen: false,
    server: { host: '127.0.0.1', port: Number(process.env.PORT), strictPort: true, open: false, https: false, proxy,
      hmr: config.server?.hmr === false ? false : { ...config.server?.hmr, host: '127.0.0.1', port: Number(process.env.PORT), clientPort: Number(process.env.PORT) },
    },
  }));
  await server.listen();
  server.printUrls();
})().catch(error => { console.error(error); process.exitCode = 1; });
