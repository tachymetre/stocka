import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const started: { kill(): void }[] = [];
afterEach(() => {
  for (const program of started.splice(0)) program.kill();
});

/** Starts the program the way `npm run serve` does. */
function start(port: number) {
  const program = spawn(process.execPath, [fileURLToPath(new URL('main.ts', import.meta.url))], {
    env: { ...process.env, API_PORT: String(port) },
  });
  started.push(program);
  return program;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('the program', () => {
  it('starts and says where', async () => {
    const port = await freePort();
    const { stdout } = start(port);
    const [line] = await new Promise<Buffer[]>((resolve) => stdout.once('data', (data) => resolve([data])));
    expect(String(line)).toContain(`http://localhost:${port}`);
    expect((await fetch(`http://localhost:${port}/api/nope`)).status).toBe(404);
  });

  it('explains itself when the port is taken', async () => {
    const other = createServer();
    await new Promise<void>((resolve) => other.listen(0, 'localhost', resolve));
    const { port } = other.address() as AddressInfo;
    const program = start(port);
    const [message, code] = await Promise.all([
      text(program.stderr),
      new Promise((resolve) => program.on('exit', resolve)),
    ]);
    other.close();
    expect(message.trim()).toBe(
      `Port ${port} is already in use. Stop the other program or set API_PORT to another number.`,
    );
    expect(code).toBe(1);
  });
});
