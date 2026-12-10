const path = require('node:path');
const os = require('node:os');

function factoryExecutionEnvironment(source = process.env, { platform = process.platform, home = os.homedir() } = {}) {
  const env = { ...source, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1' };
  const windows = platform === 'win32', delimiter = windows ? ';' : path.delimiter;
  const pathKeys = Object.keys(env).filter(key => windows ? key.toLowerCase() === 'path' : key === 'PATH');
  const inherited = pathKeys.flatMap(key => String(env[key] || '').split(delimiter));
  const additions = windows
    ? [source.APPDATA && path.win32.join(source.APPDATA, 'npm'), path.win32.join(home, '.local', 'bin')]
    : ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.opencode', 'bin')];
  const seen = new Set();
  for (const key of pathKeys) delete env[key];
  env.PATH = [...inherited, ...additions].filter(value => {
    if (!value) return false;
    const key = windows ? value.toLowerCase() : value;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).join(delimiter);
  return env;
}
module.exports = { factoryExecutionEnvironment };
