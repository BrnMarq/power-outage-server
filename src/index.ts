import 'dotenv/config';
import express from 'express';
import cron from 'node-cron';
import { pool } from './db/index.js';
import { httpsMiddleware } from './middleware/https.middleware.js';
import { v1Router } from './routes/v1.routes.js';
import { evaluateOutages } from './services/outage.service.js';

const app = express();

app.set('trust proxy', 1);
app.use(httpsMiddleware);

app.use('/api/v1', v1Router);

let isEvaluating = false;

const evaluationTask = cron.schedule('* * * * *', async () => {
  if (isEvaluating) {
    return;
  }

  isEvaluating = true;
  try {
    await evaluateOutages();
  } catch (error: unknown) {
    console.error('Error during scheduled outage evaluation:', error);
  } finally {
    isEvaluating = false;
  }
});

const port = Number(process.env.PORT) || 3000;

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Power-outage monitoring server listening on http://0.0.0.0:${port}`);
});

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);
  evaluationTask.stop();

  server.close((serverError?: Error) => {
    if (serverError) {
      console.error('Error closing HTTP server:', serverError);
    }

    pool
      .end()
      .then(() => {
        process.exit(serverError ? 1 : 0);
      })
      .catch((poolError: unknown) => {
        console.error('Error closing PostgreSQL pool:', poolError);
        process.exit(1);
      });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
