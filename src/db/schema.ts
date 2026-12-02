import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const zones = pgTable('zones', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
});

export const zoneOutages = pgTable(
  'zone_outages',
  {
    id: serial('id').primaryKey(),
    zoneId: integer('zone_id')
      .notNull()
      .references(() => zones.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('idx_unique_active_zone_outage')
      .on(table.zoneId)
      .where(sql`${table.endedAt} IS NULL`),
  ],
);

export const nodes = pgTable(
  'nodes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    zoneId: integer('zone_id')
      .notNull()
      .references(() => zones.id, { onDelete: 'restrict' }),
    alias: text('alias').notNull(),
    isp: text('isp'),
    pingIntervalSec: integer('ping_interval_sec').notNull().default(30),
    lastPingAt: timestamp('last_ping_at', { withTimezone: true }).notNull().defaultNow(),
    isOffline: boolean('is_offline').notNull().default(false),
    activeNodeOutageId: integer('active_node_outage_id').references(
      (): AnyPgColumn => nodeOutages.id,
      { onDelete: 'set null' },
    ),
  },
  (table) => [
    index('idx_nodes_offline_last_ping').on(table.isOffline, table.lastPingAt),
    index('idx_nodes_zone_offline').on(table.zoneId, table.isOffline),
  ],
);

export const nodeOutages = pgTable(
  'node_outages',
  {
    id: serial('id').primaryKey(),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onUpdate: 'cascade', onDelete: 'cascade' }),
    zoneOutageId: integer('zone_outage_id').references(() => zoneOutages.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [index('idx_node_outages_zone_outage_id').on(table.zoneOutageId)],
);
