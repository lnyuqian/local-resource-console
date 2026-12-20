// Smoke test: builds are expected to exist. Launches Electron against dist/
// with --smoke; the main process loads the renderer, prints SMOKE_OK and exits.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronBinary = require(path.join(process.cwd(), 'node_modules', 'electron'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, ['.', '--smoke'], {
  cwd: process.cwd(),
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const profileDir = path.join(os.tmpdir(), `lrc-smoke-profile-${child.pid}`);

let out = '';
child.stdout.on('data', (d) => { out += d.toString(); });
child.stderr.on('data', (d) => { out += d.toString(); });

const timer = setTimeout(() => {
  out += '\nSMOKE_TIMEOUT';
  child.kill();
}, 20000);

child.on('close', async (code) => {
  clearTimeout(timer);
  const ok = code === 0 && out.includes('SMOKE_OK');
  // Windows 上 Electron 退出瞬间仍可能短暂占用缓存文件；子进程结束后重试清理隔离 profile。
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
      if (!fs.existsSync(profileDir)) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  console.log(out.trim());
  console.log(ok ? 'SMOKE_RESULT=PASS' : `SMOKE_RESULT=FAIL code=${code}`);
  if (fs.existsSync(profileDir)) console.log(`SMOKE_WARN profile not removed: ${profileDir}`);
  process.exit(ok ? 0 : 1);
});
