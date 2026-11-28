// 開發模式：同時跑伺服端 tsc --watch 與 vite dev server，不引入任何新依賴。
import { spawn } from 'node:child_process';

const children = [];

function start(cmd, args) {
  const child = spawn(cmd, args, { stdio: 'inherit', shell: false });
  children.push(child);
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`[dev] ${cmd} 結束，結束碼 ${code}`);
    shutdown();
  });
  return child;
}

function shutdown() {
  for (const c of children) {
    if (!c.killed) { try { c.kill('SIGINT'); } catch { /* ignore */ } }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start('npx', ['tsc', '-p', 'tsconfig.server.json', '--watch']);
start('npx', ['vite']);
