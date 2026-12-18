// AntV SSR installs DOM shims on globalThis. Keep them out of Electron Main.
const { parentPort, workerData } = require('node:worker_threads');
const { renderToString } = require('@antv/infographic/ssr');
renderToString(workerData).then((svg) => parentPort.postMessage(svg));
