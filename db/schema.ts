import { date, doublePrecision, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const deliveries = pgTable("deliveries", {
  id: uuid().defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull(),
  legacyId: text("legacy_id"),
  date: date("delivery_date").notNull(),
  zone: text().notNull(),
  tonnes: doublePrecision().notNull(),
  rate: integer().notNull(),
  workerRate: integer("worker_rate").notNull(),
  fuel: doublePrecision().notNull(),
}, table => [uniqueIndex("deliveries_owner_legacy_idx").on(table.ownerId, table.legacyId)]);

export const recordLinks = pgTable("record_links", {
  ownerId: text("owner_id").primaryKey(),
  id: uuid().notNull().defaultRandom().unique(),
});
