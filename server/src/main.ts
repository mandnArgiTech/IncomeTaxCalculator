/** Start the local server. Used by the desktop app and by `npm run dev`. */
import type { Server } from "node:http";
import { createApp } from "./app.js";
import { HOST, PORT } from "./config.js";

export async function startServer(port = PORT): Promise<{ server: Server; port: number; shutdown: () => Promise<void> }> {
  let actualPort = port;
  const { app, shutdown } = createApp({ port: () => actualPort });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(port, HOST, () => resolve(s));
  });
  const addr = server.address();
  if (addr && typeof addr === "object") actualPort = addr.port;
  return { server, port: actualPort, shutdown };
}

// Run directly (development).
if (process.argv[1] && /server[\\/](src|dist)[\\/]main\.(ts|js)$/.test(process.argv[1])) {
  startServer().then(({ port }) => console.log(`CA Assistant server on http://${HOST}:${port}`));
}
