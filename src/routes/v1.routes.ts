import { Router, type Request, type Response } from 'express';
import {
  getZonesStatus,
  handleNodePing,
} from '../services/outage.service.js';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const v1Router = Router();

v1Router.get('/ping', async (req: Request, res: Response) => {
  const nodeId = req.query.id;

  if (typeof nodeId !== 'string' || !UUID_V4_REGEX.test(nodeId)) {
    res.status(400).json({ error: 'Invalid or missing node id (UUID v4 required)' });
    return;
  }

  try {
    const found = await handleNodePing(nodeId);
    if (!found) {
      res.status(404).json({ error: 'Node not found' });
      return;
    }

    res.status(200).send('OK');
  } catch (error: unknown) {
    console.error('Error handling node ping:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

v1Router.get('/status', async (_req: Request, res: Response) => {
  try {
    const status = await getZonesStatus();
    res.status(200).json(status);
  } catch (error: unknown) {
    console.error('Error fetching zones status:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});
