// @effect-diagnostics nodeBuiltinImport:off -- Node HTTP parses proxy requests and owns the Chromium-side sockets.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import type * as NodeStream from "node:stream";

export interface ProxyCredentials {
  readonly username: string;
  readonly password: string;
}

export const equalBytes = (left: Uint8Array, right: Uint8Array) =>
  left.length === right.length && NodeCrypto.timingSafeEqual(left, right);

const host = "127.0.0.1";

function readExactly(socket: NodeNet.Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const read = () => {
      const bytes = socket.read(length) as Buffer | null;
      if (bytes === null) return;
      cleanup();
      resolve(bytes);
    };
    const close = () => {
      cleanup();
      reject(new Error("SOCKS connection closed during handshake"));
    };
    const cleanup = () => {
      socket.off("readable", read);
      socket.off("close", close);
    };
    socket.on("readable", read);
    socket.once("close", close);
    if (socket.destroyed) close();
    else read();
  });
}

async function connectSocks(
  proxyPort: number,
  credentials: ProxyCredentials,
  url: URL,
  client: NodeStream.Duplex,
) {
  const socket = NodeNet.connect(proxyPort, host);
  socket.on("error", () => socket.destroy());
  const close = () => socket.destroy();
  client.once("close", close);
  socket.once("close", () => client.off("close", close));
  socket.setTimeout(30_000, close);
  try {
    if (client.destroyed) throw new Error("Preview connection closed");
    socket.write(Buffer.from([5, 1, 2]));
    if (!(await readExactly(socket, 2)).equals(Buffer.from([5, 2]))) {
      throw new Error("SOCKS authentication unavailable");
    }
    const username = Buffer.from(credentials.username);
    const password = Buffer.from(credentials.password);
    socket.write(
      Buffer.concat([
        Buffer.of(1, username.length),
        username,
        Buffer.of(password.length),
        password,
      ]),
    );
    if (!(await readExactly(socket, 2)).equals(Buffer.from([1, 0]))) {
      throw new Error("SOCKS authentication failed");
    }
    const hostname = Buffer.from(url.hostname.replace(/^\[|\]$/g, ""));
    const port = Buffer.alloc(2);
    port.writeUInt16BE(Number(url.port || (url.protocol === "https:" ? 443 : 80)));
    socket.write(Buffer.concat([Buffer.of(5, 1, 0, 3, hostname.length), hostname, port]));
    const reply = await readExactly(socket, 10);
    if (reply[1] !== 0) throw new Error("Preview destination unavailable");
    socket.setTimeout(0);
    return socket;
  } catch (cause) {
    socket.destroy();
    throw cause;
  }
}

const challenge = { "Proxy-Authenticate": 'Basic realm="Desktop preview"', Connection: "close" };

const parseUrl = (value: string | undefined, connect: boolean) => {
  if (!value || (connect && !/^(?:\[[\da-f:.]+\]|[\w.-]+):\d+$/i.test(value))) return null;
  const url = URL.parse(connect ? `https://${value}` : value);
  if (!url || url.username || url.password || url.hostname.length > 255) return null;
  return url.protocol === (connect ? "https:" : "http:") ? url : null;
};

export function startAuthenticatedPreviewProxy(socksPort: number, credentials: ProxyCredentials) {
  const authorization = Buffer.from(
    `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString("base64")}`,
  );
  const authenticated = (request: NodeHttp.IncomingMessage) =>
    equalBytes(Buffer.from(request.headers["proxy-authorization"] ?? ""), authorization);
  const sockets = new Set<NodeNet.Socket>();
  const server = NodeHttp.createServer(
    { headersTimeout: 5_000, requestTimeout: 0, connectionsCheckingInterval: 1_000 },
    (request, response) => {
      if (!authenticated(request)) {
        response.writeHead(407, challenge).end();
        return;
      }
      const url = parseUrl(request.url, false);
      if (!url) {
        response.writeHead(400).end();
        return;
      }
      void connectSocks(socksPort, credentials, url, request.socket)
        .then((socket) => {
          const headers = { ...request.headers };
          for (const name of (headers.connection ?? "").split(",")) {
            delete headers[name.trim().toLowerCase()];
          }
          delete headers["proxy-authorization"];
          delete headers["proxy-connection"];
          delete headers["keep-alive"];
          headers.host = url.host;
          headers.connection = "close";
          const agent = new NodeHttp.Agent();
          agent.createConnection = () => socket;
          const upstream = NodeHttp.request(
            url,
            { method: request.method, headers, agent },
            (incoming) => {
              response.writeHead(incoming.statusCode ?? 502, incoming.headers);
              incoming.on("error", () => response.destroy());
              incoming.pipe(response);
            },
          );
          upstream.on("error", () => {
            if (response.headersSent) response.destroy();
            else response.writeHead(502).end();
          });
          response.once("close", () => agent.destroy());
          request.pipe(upstream);
        })
        .catch(() => response.writeHead(502).end());
    },
  );
  server.on("connect", (request, client, head) => {
    if (!authenticated(request)) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Desktop preview"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
      return;
    }
    const url = parseUrl(request.url, true);
    if (!url) {
      client.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    void connectSocks(socksPort, credentials, url, client)
      .then((socket) => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) socket.write(head);
        client.pipe(socket);
        socket.pipe(client);
        socket.once("close", () => client.destroy());
      })
      .catch(() => client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"));
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  return {
    listen: () =>
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, host, () => resolve((server.address() as NodeNet.AddressInfo).port));
      }),
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
