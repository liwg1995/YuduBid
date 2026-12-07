const { parentPort, workerData } = require('node:worker_threads');
const { createFactoryAutoVersions } = require('./factoryAutoVersions.cjs');

const { userData, project, label } = workerData;
const versions = createFactoryAutoVersions({ app: { getPath: () => userData } });
parentPort.postMessage(versions.snapshot(project, label));
