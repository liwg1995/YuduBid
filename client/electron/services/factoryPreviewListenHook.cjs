// Only a server in the process tree we launched can announce ownership of this port.
const net = require('node:net');
const original = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    const address = this.address();
    if (address && address.port === Number(process.env.FACTORY_PREVIEW_PORT)) {
      console.log('FACTORY_PREVIEW_BOUND:' + process.env.FACTORY_PREVIEW_TOKEN + ':' + address.port);
    }
  });
  return original.apply(this, args);
};
