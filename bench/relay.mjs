// Only the benchmark's Unix socket crosses the network namespace.
import { createServer, connect } from 'node:net';
import { spawn } from 'node:child_process';
const [, , socket, bin, ...args] = process.argv;
createServer((local) => {
  const upstream = connect(socket);
  local.on('error', () => upstream.destroy());
  upstream.on('error', () => local.destroy());
  local.pipe(upstream).pipe(local);
}).listen(38471, '127.0.0.1', () => {
  spawn(bin, args, { stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 1));
});
