const { parentPort, workerData } = require('node:worker_threads');
const { auditFormalSuite } = require('./factoryFormalAudit.cjs');

auditFormalSuite(workerData).then(result=>parentPort.postMessage(result));
