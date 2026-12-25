import { AddressInfo, connect, createServer, Server, Socket } from 'node:net';

/** Stands between the service and Redis, so a test can cut the line or freeze it. */
export class BreakableProxy {
  private readonly sockets = new Set<Socket>();
  private mode: 'open' | 'cut' | 'frozen' = 'open';
  private constructor(private readonly server: Server) {}

  static async start(target: string): Promise<BreakableProxy> {
    const { hostname, port } = new URL(target);
    const server = createServer();
    const proxy = new BreakableProxy(server);
    server.on('connection', (client) => {
      if (proxy.mode === 'cut') { client.destroy(); return; }
      const redis = connect(Number(port), hostname);
      for (const [from, to] of [[client, redis], [redis, client]] as const) {
        proxy.sockets.add(from);
        from.on('data', (data) => { if (proxy.mode === 'open') to.write(data); });
        from.on('error', () => undefined);
        from.on('close', () => { proxy.sockets.delete(from); to.destroy(); });
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return proxy;
  }

  get url(): string {
    return `redis://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  cut(): void {
    this.mode = 'cut';
    this.sockets.forEach((socket) => socket.destroy());
  }
  freeze(): void {
    this.mode = 'frozen';
  }
  restore(): void {
    this.mode = 'open';
    this.sockets.forEach((socket) => socket.destroy());
  }
  async stop(): Promise<void> {
    this.cut();
    await new Promise((resolve) => this.server.close(resolve));
  }
}
