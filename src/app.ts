import express from 'express';
import { httpsMiddleware } from './middleware/https.middleware.js';
import { v1Router } from './routes/v1.routes.js';

export const app = express();

app.set('trust proxy', 1);
app.use(httpsMiddleware);

app.use('/api/v1', v1Router);
