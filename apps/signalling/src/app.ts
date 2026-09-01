/**
 * Express app. Deliberately tiny: CORS + a health check.
 *
 * Everything real happens over socket.io — there is no REST surface, and no
 * DB / Redis / auth library in this service.
 */
import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';
import { env } from './config/env.js';

export function createApp(): Express {
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false,
      credentials: true,
    }),
  );

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', uptime: process.uptime() });
  });

  return app;
}
