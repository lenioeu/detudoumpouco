// Sobe API (wrangler dev, D1/R2 locais) e front (Vite) juntos.
import { spawn } from 'node:child_process';

const procs = [
  spawn('npx', ['wrangler', 'dev', '--port', '8787'], { stdio: 'inherit' }),
  spawn('npx', ['vite'], { stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', (code) => { stop(); process.exitCode = code ?? 0; }));
