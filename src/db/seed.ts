import 'dotenv/config';
import { and, eq } from 'drizzle-orm';
import { createDb } from './index.js';
import { nodes, zones } from './schema.js';

async function seed(): Promise<void> {
  const { db, pool } = createDb();

  try {
    const zoneName = 'Campo Claro';
    const nodeAlias = 'Campo Claro nodo 1';

    await db
      .insert(zones)
      .values({ name: zoneName })
      .onConflictDoNothing({ target: zones.name });

    const [zone] = await db
      .select()
      .from(zones)
      .where(eq(zones.name, zoneName))
      .limit(1);

    if (!zone) {
      throw new Error(`Failed to resolve zone "${zoneName}" after insert`);
    }

    const [existingNode] = await db
      .select()
      .from(nodes)
      .where(and(eq(nodes.zoneId, zone.id), eq(nodes.alias, nodeAlias)))
      .limit(1);

    if (existingNode) {
      console.log(`Seed complete. Existing node "${nodeAlias}" UUID: ${existingNode.id}`);
      return;
    }

    const [createdNode] = await db
      .insert(nodes)
      .values({
        zoneId: zone.id,
        alias: nodeAlias,
        isp: 'Vnet',
        pingIntervalSec: 30,
      })
      .returning({ id: nodes.id });

    if (!createdNode) {
      throw new Error(`Failed to create node "${nodeAlias}"`);
    }

    console.log(`Seed complete. Created node "${nodeAlias}" UUID: ${createdNode.id}`);
  } finally {
    await pool.end();
  }
}

seed().catch((error: unknown) => {
  console.error('Database seed failed:', error);
  process.exitCode = 1;
});
