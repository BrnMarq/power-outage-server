import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { createDb } from '../db/index.js';
import { nodeOutages, nodes, zoneOutages, zones } from '../db/schema.js';

export const MISSED_PING_THRESHOLD = 3;
export const ZONE_OUTAGE_THRESHOLD_NUMERATOR = 3;
export const ZONE_OUTAGE_THRESHOLD_DENOMINATOR = 4;
export const SIMULTANEOUS_DROP_WINDOW_MINUTES = 5;

function meetsOutageConsensus(offlineNodes: number, totalNodes: number): boolean {
  return (
    totalNodes > 0 &&
    offlineNodes * ZONE_OUTAGE_THRESHOLD_DENOMINATOR >=
      totalNodes * ZONE_OUTAGE_THRESHOLD_NUMERATOR
  );
}

export interface ZoneStatus {
  zoneId: number;
  zoneName: string;
  totalNodes: number;
  offlineNodes: number;
  hasActiveOutage: boolean;
  outageStartedAt: string | null;
}

export async function handleNodePing(
  nodeId: string,
  databaseUrl?: string,
): Promise<boolean> {
  const { db, pool } = createDb(databaseUrl);

  try {
    return await db.transaction(async (tx) => {
    const [updatedNode] = await tx
      .update(nodes)
      .set({ lastPingAt: sql`NOW()` })
      .where(eq(nodes.id, nodeId))
      .returning({
        id: nodes.id,
        zoneId: nodes.zoneId,
        isOffline: nodes.isOffline,
        activeNodeOutageId: nodes.activeNodeOutageId,
      });

    if (!updatedNode) {
      return false;
    }

    if (updatedNode.isOffline) {
      if (updatedNode.activeNodeOutageId !== null) {
        await tx
          .update(nodeOutages)
          .set({ endedAt: sql`NOW()` })
          .where(
            and(
              eq(nodeOutages.id, updatedNode.activeNodeOutageId),
              isNull(nodeOutages.endedAt),
            ),
          );
      }

      await tx
        .update(nodes)
        .set({
          isOffline: false,
          activeNodeOutageId: null,
        })
        .where(eq(nodes.id, updatedNode.id));

      const [zoneCounts] = await tx
        .select({
          totalNodes: sql<number>`cast(count(*) as int)`,
          offlineNodes: sql<number>`cast(count(*) filter (where ${nodes.isOffline} = true) as int)`,
        })
        .from(nodes)
        .where(
          and(eq(nodes.zoneId, updatedNode.zoneId), isNotNull(nodes.lastPingAt)),
        );

      const totalNodes = zoneCounts?.totalNodes ?? 0;
      const offlineNodes = zoneCounts?.offlineNodes ?? 0;

      if (!meetsOutageConsensus(offlineNodes, totalNodes)) {
        await tx
          .update(zoneOutages)
          .set({ endedAt: sql`NOW()` })
          .where(
            and(
              eq(zoneOutages.zoneId, updatedNode.zoneId),
              isNull(zoneOutages.endedAt),
            ),
          );
      }
    }

    return true;
    });
  } finally {
    await pool.end();
  }
}

export async function evaluateOutages(databaseUrl?: string): Promise<void> {
  const { db, pool } = createDb(databaseUrl);

  try {
    await db.transaction(async (tx) => {
    const timedOutNodes = await tx
      .select({
        id: nodes.id,
        zoneId: nodes.zoneId,
        pingIntervalSec: nodes.pingIntervalSec,
        lastPingAt: nodes.lastPingAt,
      })
      .from(nodes)
      .where(
        and(
          eq(nodes.isOffline, false),
          isNotNull(nodes.lastPingAt),
          sql`${nodes.lastPingAt} < NOW() - make_interval(secs => ${nodes.pingIntervalSec} * ${MISSED_PING_THRESHOLD})`,
        ),
      )
      .for('update', { skipLocked: true });

    for (const node of timedOutNodes) {
      if (!node.lastPingAt) {
        continue;
      }

      const startedAt = new Date(
        node.lastPingAt.getTime() + node.pingIntervalSec * 1000,
      );

      const [activeZoneOutage] = await tx
        .select({ id: zoneOutages.id })
        .from(zoneOutages)
        .where(
          and(
            eq(zoneOutages.zoneId, node.zoneId),
            isNull(zoneOutages.endedAt),
          ),
        )
        .limit(1);

      const [createdNodeOutage] = await tx
        .insert(nodeOutages)
        .values({
          nodeId: node.id,
          zoneOutageId: activeZoneOutage?.id ?? null,
          startedAt,
        })
        .returning({ id: nodeOutages.id });

      if (!createdNodeOutage) {
        throw new Error(`Failed to create node_outages row for node ${node.id}`);
      }

      await tx
        .update(nodes)
        .set({
          isOffline: true,
          activeNodeOutageId: createdNodeOutage.id,
        })
        .where(eq(nodes.id, node.id));
    }

    const zoneAggregates = await tx
      .select({
        zoneId: zones.id,
        totalNodes: sql<number>`cast(count(${nodes.id}) as int)`,
        offlineNodes: sql<number>`cast(count(${nodes.id}) filter (where ${nodes.isOffline} = true) as int)`,
      })
      .from(zones)
      .leftJoin(
        nodes,
        and(eq(nodes.zoneId, zones.id), isNotNull(nodes.lastPingAt)),
      )
      .groupBy(zones.id);

    for (const zone of zoneAggregates) {
      if (!meetsOutageConsensus(zone.offlineNodes, zone.totalNodes)) {
        await tx
          .update(zoneOutages)
          .set({ endedAt: sql`NOW()` })
          .where(
            and(
              eq(zoneOutages.zoneId, zone.zoneId),
              isNull(zoneOutages.endedAt),
            ),
          );
        continue;
      }

      let [activeZoneOutage] = await tx
        .select({ id: zoneOutages.id })
        .from(zoneOutages)
        .where(
          and(
            eq(zoneOutages.zoneId, zone.zoneId),
            isNull(zoneOutages.endedAt),
          ),
        )
        .limit(1);

      if (!activeZoneOutage) {
        // Require >=75% of initialized nodes to have dropped within the simultaneous-drop window
        // before opening a new zone outage, preventing isolated stale node outages from triggering one.
        const recentDropConditions = and(
          eq(nodes.zoneId, zone.zoneId),
          eq(nodes.isOffline, true),
          isNotNull(nodes.lastPingAt),
          isNull(nodeOutages.endedAt),
          sql`${nodeOutages.startedAt} >= NOW() - make_interval(mins => ${SIMULTANEOUS_DROP_WINDOW_MINUTES})`,
        );

        const [recentDropSummary] = await tx
          .select({
            recentOfflineNodes: sql<number>`cast(count(distinct ${nodes.id}) as int)`,
          })
          .from(nodeOutages)
          .innerJoin(nodes, eq(nodes.id, nodeOutages.nodeId))
          .where(recentDropConditions);

        const recentOfflineNodes = recentDropSummary?.recentOfflineNodes ?? 0;

        if (!meetsOutageConsensus(recentOfflineNodes, zone.totalNodes)) {
          continue;
        }

        const [earliestRecentOutage] = await tx
          .select({ startedAt: nodeOutages.startedAt })
          .from(nodeOutages)
          .innerJoin(nodes, eq(nodes.id, nodeOutages.nodeId))
          .where(recentDropConditions)
          .orderBy(asc(nodeOutages.startedAt))
          .limit(1);

        const outageStartedAt = earliestRecentOutage?.startedAt ?? new Date();

        const [createdZoneOutage] = await tx
          .insert(zoneOutages)
          .values({
            zoneId: zone.zoneId,
            startedAt: outageStartedAt,
          })
          .onConflictDoNothing()
          .returning({ id: zoneOutages.id });

        if (createdZoneOutage) {
          activeZoneOutage = createdZoneOutage;
        } else {
          [activeZoneOutage] = await tx
            .select({ id: zoneOutages.id })
            .from(zoneOutages)
            .where(
              and(
                eq(zoneOutages.zoneId, zone.zoneId),
                isNull(zoneOutages.endedAt),
              ),
            )
            .limit(1);
        }

        if (!activeZoneOutage) {
          continue;
        }
      }

      const zoneNodeIdsSubquery = tx
        .select({ id: nodes.id })
        .from(nodes)
        .where(eq(nodes.zoneId, zone.zoneId));

      await tx
        .update(nodeOutages)
        .set({ zoneOutageId: activeZoneOutage.id })
        .where(
          and(
            isNull(nodeOutages.endedAt),
            isNull(nodeOutages.zoneOutageId),
            inArray(nodeOutages.nodeId, zoneNodeIdsSubquery),
          ),
        );
    }
    });
  } finally {
    await pool.end();
  }
}

export async function getZonesStatus(
  databaseUrl?: string,
): Promise<ZoneStatus[]> {
  const { db, pool } = createDb(databaseUrl);

  try {
    const rows = await db
      .select({
        zoneId: zones.id,
        zoneName: zones.name,
        totalNodes: sql<number>`cast(count(${nodes.id}) as int)`,
        offlineNodes: sql<number>`cast(count(${nodes.id}) filter (where ${nodes.isOffline} = true) as int)`,
        outageStartedAt: zoneOutages.startedAt,
      })
      .from(zones)
      .leftJoin(
        nodes,
        and(eq(nodes.zoneId, zones.id), isNotNull(nodes.lastPingAt)),
      )
      .leftJoin(
        zoneOutages,
        and(eq(zoneOutages.zoneId, zones.id), isNull(zoneOutages.endedAt)),
      )
      .groupBy(zones.id, zones.name, zoneOutages.id, zoneOutages.startedAt)
      .orderBy(zones.id);

    return rows.map((row) => ({
      zoneId: row.zoneId,
      zoneName: row.zoneName,
      totalNodes: row.totalNodes,
      offlineNodes: row.offlineNodes,
      hasActiveOutage: row.outageStartedAt !== null,
      outageStartedAt: row.outageStartedAt
        ? row.outageStartedAt.toISOString()
        : null,
    }));
  } finally {
    await pool.end();
  }
}
