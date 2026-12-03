import 'dotenv/config';
import cron from 'node-cron';
import { app } from './app.js';
import { evaluateOutages } from './services/outage.service.js';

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
      process.exit(1);
      return;
    }

    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
