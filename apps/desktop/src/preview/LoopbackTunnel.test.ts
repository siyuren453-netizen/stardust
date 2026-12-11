import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { EnvironmentId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import { expect, it } from "@effect/vitest";
import * as NodeNet from "node:net";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A local HTTP origin exercises the Chromium proxy bridge.
import * as NodeHttp from "node:http";
import * as NodeEvents from "node:events";
import { vi } from "vite-plus/test";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as LoopbackTunnel from "./LoopbackTunnel.ts";
import { app } from "electron";

vi.mock("electron", () => ({ app: new NodeEvents.EventEmitter() }));
const testProxies = vi.hoisted(() => new Map<number, number>());
vi.mock("./AuthenticatedPreviewProxy.ts", async (original) => {
  const module = await original<typeof import("./AuthenticatedPreviewProxy.ts")>();
  return {
    ...module,
    startAuthenticatedPreviewProxy: (
      socksPort: number,
      credentials: { username: string; password: string },
    ) => {
      const proxy = module.startAuthenticatedPreviewProxy(socksPort, credentials);
      let port: number | undefined;
      return {
        close: () => {
          if (port !== undefined) testProxies.delete(port);
          proxy.close();
        },
        listen: async () => {
          port = await proxy.listen();
          testProxies.set(port, socksPort);
          return port;
        },
      };
    },
  };
});

const addressPort = (server: NodeNet.Server | NodeWS.WebSocketServer) =>
  (server.address() as NodeNet.AddressInfo).port;

const closeServer = (server: NodeNet.Server | NodeWS.WebSocketServer) =>
  Effect.promise(
    () =>
      new Promise<void>((resolve) => {
        if (server instanceof NodeWS.WebSocketServer) {
          for (const client of server.clients) client.terminate();
        }
        server.close(() => resolve());
      }),
  );

/** A local listener that must never see a connection: the reviewer's own localhost server. */
const listenDecoyOn = (host: string) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ server: NodeNet.Server; connections: () => number }>((resolve, reject) => {
          let connections = 0;
          const server = NodeNet.createServer((socket) => {
            connections++;
            socket.destroy();
          });
          server.once("error", reject);
          server.listen(0, host, () => resolve({ server, connections: () => connections }));
        }),
    ),
    ({ server }) => closeServer(server),
  );
const listenDecoy = listenDecoyOn("127.0.0.1");

/** Stands in for the environment's /api/preview/tunnel: echoes each frame behind a 0xee byte. */
const listenEndpoint = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ server: NodeWS.WebSocketServer; requests: string[] }>((resolve) => {
        const requests: string[] = [];
        const server: NodeWS.WebSocketServer = new NodeWS.WebSocketServer(
          { port: 0, host: "127.0.0.1" },
          () => resolve({ server, requests }),
        );
        server.on("connection", (socket: NodeWS.WebSocket, request: { url?: string }) => {
          requests.push(request.url ?? "");
          socket.on("message", (data: Buffer) =>
            socket.send(Buffer.concat([Uint8Array.of(0xee), data])),
          );
        });
      }),
  ),
  ({ server }) => closeServer(server),
);

const unusedPort = Effect.promise(
  () =>
    new Promise<number>((resolve) => {
      const server = NodeNet.createServer();
      server.listen(0, "127.0.0.1", () => {
        const port = addressPort(server);
        server.close(() => resolve(port));
      });
    }),
);

type HostLayer =
  | Layer.Layer<FileSystem.FileSystem>
  | Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>
  | Layer.Layer<never>;

/** The tunnel service, with every access request answered with `tunnelUrl`. */
const makeTunnel = (
  /** A function answers each access request with its current value. */
  tunnelUrl: string | null | (() => string | null),
  host?: HostLayer,
) =>
  Effect.gen(function* () {
    const accessRequests = yield* Queue.unbounded<string>();
    const window = {
      isDestroyed: () => false,
      webContents: {
        send: (_channel: string, request: { readonly requestId: string }) =>
          Queue.offerUnsafe(accessRequests, request.requestId),
      },
    };
    const services = yield* Layer.build(
      LoopbackTunnel.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ElectronWindow.ElectronWindow, {
              currentMainOrFirst: Effect.succeedSome(window as unknown as Electron.BrowserWindow),
            }),
            host ?? Layer.empty,
            SecureRandom.layerWebCrypto,
            NetService.layer,
          ),
        ),
        Layer.provide(NodeServices.layer),
      ),
    );
    const tunnel = Context.get(services, LoopbackTunnel.LoopbackTunnel);
    yield* Queue.take(accessRequests).pipe(
      Effect.flatMap((requestId) =>
        tunnel.resolveAccess({
          requestId,
          url: typeof tunnelUrl === "function" ? tunnelUrl() : tunnelUrl,
        }),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
    return tunnel;
  });

/** Routes a stand-in session through the tunnel and returns its SOCKS listener port. */
const routeThroughTunnel = (tunnelUrl: string | null, host?: HostLayer) =>
  Effect.gen(function* () {
    const tunnel = yield* makeTunnel(tunnelUrl, host);
    let proxyRules = "";
    const session = {
      setProxy: async (config: Electron.ProxyConfig) => {
        proxyRules = config.proxyRules ?? "";
      },
      closeAllConnections: async () => undefined,
      webRequest: { onBeforeRequest: () => undefined },
    };
    yield* tunnel.route({
      environmentId: "remote",
      session: session as unknown as Electron.Session,
      tunnelled: true,
    });
    const proxyPort = Number(new URL(proxyRules).port);
    let authorization: string | undefined;
    const callback = (username: string, password: string) => {
      authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
    };
    const challenge = {
      host: "127.0.0.1",
      port: proxyPort,
      isProxy: true,
      realm: "Desktop preview",
    };
    app.emit(
      "login",
      { preventDefault: () => undefined },
      { session: {} },
      {},
      challenge,
      callback,
    );
    expect(authorization).toBeUndefined();
    app.emit("login", { preventDefault: () => undefined }, { session }, {}, challenge, callback);
    expect(authorization).toBeDefined();
    return { proxyPort, socksPort: testProxies.get(proxyPort)!, authorization: authorization! };
  });

/** Greets the SOCKS listener and sends a CONNECT for `host:port`; resolves with the reply. */
const socksConnect = (
  proxy: { socksPort: number; authorization: string },
  host: string,
  port: number,
  authentication: "correct" | "incorrect" | "missing" = "correct",
) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ socket: NodeNet.Socket; reply: Buffer }>((resolve, reject) => {
          const socket = NodeNet.connect(proxy.socksPort, "127.0.0.1", () => {
            socket.write(Uint8Array.of(5, 1, authentication === "missing" ? 0 : 2));
          });
          let received = Buffer.alloc(0);
          let stage = "greeting";
          const onData = (chunk: Buffer) => {
            received = Buffer.concat([received, chunk]);
            if (stage === "greeting" && received.length >= 2) {
              if (received[1] !== 2) return resolve({ socket, reply: received.subarray(0, 2) });
              stage = "auth";
              received = received.subarray(2);
              const [username, password] = Buffer.from(proxy.authorization.slice(6), "base64")
                .toString()
                .split(":");
              const supplied = authentication === "correct" ? password! : "wrong";
              socket.write(
                Buffer.concat([
                  Buffer.of(1, username!.length),
                  Buffer.from(username!),
                  Buffer.of(supplied.length),
                  Buffer.from(supplied),
                ]),
              );
            }
            if (stage === "auth" && received.length >= 2) {
              if (received[1] !== 0) return resolve({ socket, reply: received.subarray(0, 2) });
              stage = "connect";
              received = received.subarray(2);
              const destination = Buffer.alloc(2);
              destination.writeUInt16BE(port);
              socket.write(
                Buffer.concat([
                  Uint8Array.of(5, 1, 0, 3, host.length),
                  Buffer.from(host, "latin1"),
                  destination,
                ]),
              );
            }
            if (stage === "connect" && received.length >= 10) {
              socket.off("data", onData);
              resolve({ socket, reply: received.subarray(0, 10) });
            }
          };
          socket.on("data", onData);
          socket.on("error", reject);
        }),
    ),
    ({ socket }) => Effect.sync(() => socket.destroy()),
  );

it.live.each(["localhost", "localhost."])(
  "carries a loopback CONNECT for %s over the tunnel WebSocket, not to local listeners",
  (host) =>
    Effect.gen(function* () {
      const decoy = yield* listenDecoy;
      const endpoint = yield* listenEndpoint;
      const proxyPort = yield* routeThroughTunnel(
        `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel?wsTicket=t`,
      );
      const { socket, reply } = yield* socksConnect(proxyPort, host, addressPort(decoy.server));
      expect(reply[1]).toBe(0);
      const echoed = yield* Effect.promise(
        () =>
          new Promise<number[]>((resolve) => {
            socket.once("data", (chunk) => resolve([...chunk]));
            socket.write(Uint8Array.of(1, 2, 3));
          }),
      );
      expect(echoed).toEqual([0xee, 1, 2, 3]);
      expect(endpoint.requests).toEqual([
        `/api/preview/tunnel?wsTicket=t&port=${addressPort(decoy.server)}`,
      ]);
      expect(decoy.connections()).toBe(0);
    }),
);

it.live.each([
  { case: "a non-loopback destination", host: "192.168.1.20", tunnel: "endpoint" },
  { case: "no tunnel URL", host: "127.0.0.1", tunnel: "none" },
  { case: "an unreachable tunnel endpoint", host: "localhost", tunnel: "unreachable" },
] as const)("fails the SOCKS request for $case without dialling locally", ({ host, tunnel }) =>
  Effect.gen(function* () {
    const decoy = yield* listenDecoy;
    const endpoint = yield* listenEndpoint;
    const endpointPort =
      tunnel === "unreachable" ? yield* unusedPort : addressPort(endpoint.server);
    const proxyPort = yield* routeThroughTunnel(
      tunnel === "none" ? null : `ws://127.0.0.1:${endpointPort}/api/preview/tunnel`,
    );
    const { reply } = yield* socksConnect(proxyPort, host, addressPort(decoy.server));
    expect(reply[1]).not.toBe(0);
    expect(endpoint.requests).toEqual([]);
    expect(decoy.connections()).toBe(0);
  }),
);

/** Stands in for the system's own tools: each command prints what `print` returns for it. */
const systemTools = (print: (command: string, args: ReadonlyArray<string>) => string) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        const { command: name, args } = command as unknown as {
          readonly command: string;
          readonly args: ReadonlyArray<string>;
        };
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.make(new TextEncoder().encode(print(name, args))),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    ),
  );

it.live.each(["darwin", "win32"] as const)(
  "requires the preview instance credentials on %s without looking up the socket owner",
  (platform) =>
    Effect.gen(function* () {
      const endpoint = yield* listenEndpoint;
      const commands: Array<string> = [];
      const proxy = yield* routeThroughTunnel(
        `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`,
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, platform),
          systemTools((command) => {
            commands.push(command);
            return "";
          }),
        ),
      );
      for (const authentication of ["missing", "incorrect"] as const) {
        const { reply } = yield* socksConnect(proxy, "localhost", 9000, authentication);
        expect(reply[1]).not.toBe(0);
      }
      expect(endpoint.requests).toEqual([]);
      const { reply } = yield* socksConnect(proxy, "localhost", 9000);
      expect(reply[1]).toBe(0);
      expect(endpoint.requests).toHaveLength(1);
      expect(commands).toEqual([]);
    }),
);

it.live("rejects credentials issued to another preview tunnel instance", () =>
  Effect.gen(function* () {
    const endpoint = yield* listenEndpoint;
    const url = `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`;
    const first = yield* routeThroughTunnel(url);
    const second = yield* routeThroughTunnel(url);
    expect(first.authorization).not.toBe(second.authorization);
    const { reply } = yield* socksConnect(
      { socksPort: second.socksPort, authorization: first.authorization },
      "localhost",
      9000,
    );
    expect(reply).toEqual(Buffer.of(1, 1));
    expect(endpoint.requests).toEqual([]);
  }),
);

it.live("challenges Chromium and forwards HTTP without exposing proxy credentials", () =>
  Effect.gen(function* () {
    const upstream = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<NodeHttp.Server>((resolve) => {
            const server = NodeHttp.createServer((request, response) => {
              response.end(JSON.stringify({ url: request.url, headers: request.headers }));
            });
            server.listen(0, "127.0.0.1", () => resolve(server));
          }),
      ),
      (server) =>
        Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
    );
    const originPort = (upstream.address() as NodeNet.AddressInfo).port;
    const { proxyPort, authorization } = yield* routeThroughTunnel(
      `ws://127.0.0.1:${originPort}/api/preview/tunnel`,
    );
    const get = (headers: Record<string, string>) =>
      Effect.promise(
        () =>
          new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
            NodeHttp.get(
              {
                host: "127.0.0.1",
                port: proxyPort,
                path: `http://127.0.0.1:${originPort}/test?q=1`,
                headers,
                agent: false,
              },
              (response) => {
                response.setEncoding("utf8");
                let body = "";
                response.on("data", (part: string) => {
                  body += part;
                });
                response.on("end", () => resolve({ status: response.statusCode, body }));
              },
            ).on("error", reject);
          }),
      );
    expect((yield* get({})).status).toBe(407);
    const result = yield* get({ "proxy-authorization": authorization });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ url: "/test?q=1" });
    expect(result.body).not.toContain("proxy-authorization");
  }),
);

it.live.each([
  { scenario: "oversized", bytes: Buffer.alloc(1025) },
  { scenario: "stalled", bytes: Buffer.of(5) },
])("closes a $scenario SOCKS handshake without dialing the destination", ({ bytes }) =>
  Effect.gen(function* () {
    const endpoint = yield* listenEndpoint;
    const { socksPort } = yield* routeThroughTunnel(
      `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`,
      Layer.succeed(HostProcess.Platform, "win32"),
    );
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          const socket = NodeNet.connect(socksPort, "127.0.0.1", () => {
            socket.write(bytes);
          });
          socket.on("error", reject);
          socket.on("close", () => resolve());
        }),
    );
    expect(endpoint.requests).toEqual([]);
  }),
);

it.live("connects straight to the environment's own forwarded origin port", () =>
  Effect.gen(function* () {
    // Over SSH the origin is a local forward, and signed file previews load from it.
    const received: number[] = [];
    const origin = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<NodeNet.Server>((resolve) => {
            const server = NodeNet.createServer((socket) =>
              socket.on("data", (chunk) => {
                received.push(...chunk);
                socket.write(chunk);
              }),
            );
            server.listen(0, "127.0.0.1", () => resolve(server));
          }),
      ),
      closeServer,
    );
    const port = addressPort(origin);
    const proxyPort = yield* routeThroughTunnel(`ws://127.0.0.1:${port}/api/preview/tunnel`);
    const { socket, reply } = yield* socksConnect(proxyPort, "127.0.0.1", port);
    expect(reply[1]).toBe(0);
    const echoed = yield* Effect.promise(
      () =>
        new Promise<number[]>((resolve) => {
          socket.once("data", (chunk) => resolve([...chunk]));
          socket.write(Uint8Array.of(7, 8));
        }),
    );
    expect(echoed).toEqual([7, 8]);
    expect(received).toEqual([7, 8]);
  }),
);

/** Connects to a local port, sends `bytes`, and resolves with the first chunk back. */
const exchange = (port: number, bytes: Uint8Array) =>
  Effect.promise(
    () =>
      new Promise<number[]>((resolve, reject) => {
        const socket = NodeNet.connect(port, "127.0.0.1", () => socket.write(bytes));
        socket.once("data", (chunk) => {
          resolve([...chunk]);
          socket.destroy();
        });
        socket.on("error", reject);
      }),
  );

const refusesConnections = (port: number) =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolve) => {
        const socket = NodeNet.connect(port, "127.0.0.1", () => {
          socket.destroy();
          resolve(false);
        });
        socket.on("error", () => resolve(true));
      }),
  );

it.live("forwards a port over the tunnel on the same local port until stopped", () =>
  Effect.gen(function* () {
    const endpoint = yield* listenEndpoint;
    const remotePort = yield* unusedPort;
    const tunnel = yield* makeTunnel(
      `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel?wsTicket=t`,
    );
    const announced: number[][] = [];
    yield* tunnel.subscribeForwards((forwards) =>
      Effect.sync(() => announced.push(forwards.map((forward) => forward.localPort))),
    );
    const environmentId = EnvironmentId.make("remote");
    const forward = yield* tunnel.forward({ environmentId, remotePort });
    expect(forward).toEqual({ environmentId, remotePort, localPort: remotePort });

    expect(yield* exchange(remotePort, Uint8Array.of(4, 5))).toEqual([0xee, 4, 5]);
    // The first request is the same-machine probe.
    expect(endpoint.requests.at(-1)).toBe(`/api/preview/tunnel?wsTicket=t&port=${remotePort}`);

    yield* tunnel.stopForward({ environmentId, remotePort });
    expect(yield* refusesConnections(remotePort)).toBe(true);
    expect(yield* tunnel.forwards).toEqual([]);
    expect(announced).toEqual([[remotePort], []]);
  }),
);

it.live.each([true, false])(
  "preserves macOS socket ownership checks for a plain forwarded port (owner matches: %s)",
  (owned) =>
    Effect.gen(function* () {
      const endpoint = yield* listenEndpoint;
      const uid = process.getuid?.() ?? 501;
      let clientPort = 0;
      let localPort = 0;
      const commands: string[] = [];
      const tunnel = yield* makeTunnel(
        `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`,
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "darwin"),
          Layer.succeed(HostProcess.UserId, uid),
          systemTools((command) => {
            commands.push(command);
            const listener = `127.0.0.1:${localPort}`;
            const client = `127.0.0.1:${clientPort}`;
            return `p100\nu${uid}\nf10\nn${listener}->${client}\np200\nu${owned ? uid : uid + 1}\nf12\nn${client}->${listener}\n`;
          }),
        ),
      );
      const forward = yield* tunnel.forward({
        environmentId: EnvironmentId.make("remote"),
        remotePort: yield* unusedPort,
      });
      localPort = forward.localPort;
      const echoed = yield* Effect.promise(
        () =>
          new Promise<number[]>((resolve, reject) => {
            const client = NodeNet.connect(localPort, "127.0.0.1", () => {
              clientPort = client.localPort!;
              client.write(Uint8Array.of(4));
            });
            client.once("data", (bytes) => {
              client.destroy();
              resolve([...bytes]);
            });
            client.once("close", () => resolve([]));
            client.once("error", reject);
          }),
      );
      expect(echoed).toEqual(owned ? [0xee, 4] : []);
      expect(commands).toEqual(["/usr/sbin/lsof"]);
    }),
);

const hasIpv6Loopback = await new Promise<boolean>((resolve) => {
  const probe = NodeNet.createServer();
  probe.once("error", () => resolve(false));
  probe.listen(0, "::1", () => probe.close(() => resolve(true)));
});

// Vite listens on ::1 by default on macOS, and Node's default listen is ::.
it.live.each(hasIpv6Loopback ? ["127.0.0.1", "::1", "::"] : ["127.0.0.1"])(
  "moves a forward to a free port when its own is taken here on %s",
  (host) =>
    Effect.gen(function* () {
      const decoy = yield* listenDecoyOn(host);
      const endpoint = yield* listenEndpoint;
      const remotePort = addressPort(decoy.server);
      const tunnel = yield* makeTunnel(
        `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`,
      );
      const forward = yield* tunnel.forward({
        environmentId: EnvironmentId.make("remote"),
        remotePort,
      });
      expect(forward.localPort).not.toBe(remotePort);

      expect(yield* exchange(forward.localPort, Uint8Array.of(6))).toEqual([0xee, 6]);
      expect(endpoint.requests.at(-1)).toBe(`/api/preview/tunnel?port=${remotePort}`);
      expect(decoy.connections()).toBe(0);
    }),
);

/** An environment on this machine: each tunnel connection dials the requested local port. */
const listenSameMachineEndpoint = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<NodeWS.WebSocketServer>((resolve) => {
        const server: NodeWS.WebSocketServer = new NodeWS.WebSocketServer(
          { port: 0, host: "127.0.0.1" },
          () => resolve(server),
        );
        server.on("connection", (socket: NodeWS.WebSocket, request: { url?: string }) => {
          const port = Number(new URL(request.url ?? "", "ws://x").searchParams.get("port"));
          const local = NodeNet.connect(port, "127.0.0.1");
          local.on("data", (chunk) => socket.send(chunk));
          local.on("error", () => socket.close());
          socket.on("message", (data: Buffer) => local.write(data));
          socket.on("close", () => local.destroy());
        });
      }),
  ),
  closeServer,
);

it.live("refuses to forward from an environment that shares this machine's loopback", () =>
  Effect.gen(function* () {
    const endpoint = yield* listenSameMachineEndpoint;
    const remotePort = yield* unusedPort;
    const tunnel = yield* makeTunnel(`ws://127.0.0.1:${addressPort(endpoint)}/api/preview/tunnel`);
    const error = yield* tunnel
      .forward({ environmentId: EnvironmentId.make("remote"), remotePort })
      .pipe(Effect.flip);
    expect(error._tag).toBe("LoopbackTunnelSameMachineError");
    expect(yield* refusesConnections(remotePort)).toBe(true);
    expect(yield* tunnel.forwards).toEqual([]);
  }),
);

it.live(
  "forwards nothing while the environment is out of reach, then forwards once it is back",
  () =>
    Effect.gen(function* () {
      const endpoint = yield* listenEndpoint;
      const remotePort = yield* unusedPort;
      let access: string | null = null;
      const tunnel = yield* makeTunnel(() => access);
      const environmentId = EnvironmentId.make("remote");

      const unavailable = yield* tunnel.forward({ environmentId, remotePort }).pipe(Effect.flip);
      expect(unavailable._tag).toBe("LoopbackTunnelUnavailableError");
      expect(yield* refusesConnections(remotePort)).toBe(true);
      expect(yield* tunnel.forwards).toEqual([]);

      access = `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`;
      const forward = yield* tunnel.forward({ environmentId, remotePort });
      expect(yield* exchange(forward.localPort, Uint8Array.of(9))).toEqual([0xee, 9]);
    }),
);

/** The environment's tunnel route refusing every port with a 502, as for a port nothing listens on. */
const listenRefusingEndpoint = (headers: Record<string, string>) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<NodeWS.WebSocketServer>((resolve) => {
          const server: NodeWS.WebSocketServer = new NodeWS.WebSocketServer(
            {
              port: 0,
              host: "127.0.0.1",
              verifyClient: (_info, done) => done(false, 502, "Bad Gateway", headers),
            },
            () => resolve(server),
          );
        }),
    ),
    closeServer,
  );

it.live.each([
  { case: "the environment reports nothing on the probe port", refused: true },
  { case: "the tunnel fails for another reason", refused: false },
])("decides a forward's machine only on proof: $case", ({ refused }) =>
  Effect.gen(function* () {
    const endpoint = yield* listenRefusingEndpoint(
      refused ? { "x-t3-tunnel-port-refused": "1" } : {},
    );
    const remotePort = yield* unusedPort;
    const tunnel = yield* makeTunnel(`ws://127.0.0.1:${addressPort(endpoint)}/api/preview/tunnel`);
    const result = yield* tunnel
      .forward({ environmentId: EnvironmentId.make("remote"), remotePort })
      .pipe(Effect.result);
    if (refused) {
      expect(Result.isSuccess(result)).toBe(true);
    } else {
      expect(Result.isFailure(result) && result.failure._tag).toBe(
        "LoopbackTunnelUnavailableError",
      );
      expect(yield* refusesConnections(remotePort)).toBe(true);
    }
  }),
);

it.live("closes connections beyond a forward's limit without tunnelling them", () =>
  Effect.gen(function* () {
    const endpoint = yield* listenEndpoint;
    const tunnel = yield* makeTunnel(
      `ws://127.0.0.1:${addressPort(endpoint.server)}/api/preview/tunnel`,
    );
    const forward = yield* tunnel.forward({
      environmentId: EnvironmentId.make("remote"),
      remotePort: yield* unusedPort,
    });
    const open = () =>
      Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<NodeNet.Socket>((resolve) => {
              const socket = NodeNet.connect(forward.localPort, "127.0.0.1", () => {
                socket.once("data", () => resolve(socket));
                socket.write(Uint8Array.of(1));
              });
            }),
        ),
        (socket) => Effect.sync(() => socket.destroy()),
      );
    yield* Effect.forEach(Array.from({ length: 64 }), open, { concurrency: "unbounded" });
    const tunnelled = endpoint.requests.length;
    const closed = yield* Effect.promise(
      () =>
        new Promise<boolean>((resolve) => {
          const socket = NodeNet.connect(forward.localPort, "127.0.0.1");
          socket.on("error", () => {});
          socket.on("close", () => resolve(true));
          socket.on("data", () => resolve(false));
          socket.write(Uint8Array.of(2));
        }),
    );
    expect(closed).toBe(true);
    expect(endpoint.requests.length).toBe(tunnelled);
  }),
);
