/**
 * Entry point: build the express app, wrap it in an http server, attach
 * socket.io, listen.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { createSocketServer } from './sockets/index.js';
import { logger } from './utils/logger.js';

function main(): void {
  const app = createApp();
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);

  httpServer.listen(env.PORT, () => {
    logger.info(
      { port: env.PORT, corsOrigins: env.CORS_ORIGINS, env: env.NODE_ENV },
      'signalling server listening',
    );
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    io.close(() => {
      httpServer.close(() => process.exit(0));
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
