// Why this exists: if ELECTRON_RUN_AS_NODE is present (even as an empty
// string), Electron boots as plain Node instead of a GUI app and crashes with
// "Cannot read properties of undefined (reading 'isPackaged')". `cross-env X=`
// cannot unset a variable, so we delete it from the child environment here.
const { spawn } = require('child_process');
const path = require('path');

const electronBinary = require(path.join(process.cwd(), 'node_modules', 'electron'));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
});

child.on('close', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
