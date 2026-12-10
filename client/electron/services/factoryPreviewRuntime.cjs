const net = require('node:net');
const { randomBytes } = require('node:crypto');

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
const portConflict = value => /EADDRINUSE|address already in use|Port \d+ is already in use/i.test(value || '');
const bindingToken = () => randomBytes(16).toString('hex');
module.exports = { availablePort, portConflict, bindingToken };
