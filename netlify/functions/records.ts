import { getUser } from "@netlify/identity";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { deliveries, recordLinks } from "../../db/schema.js";
import { deliveryTotals, RATES, workerRateForTonnes } from "../../src/delivery-rules.js";

const recordFields = {
  id: deliveries.id,
  date: deliveries.date,
  zone: deliveries.zone,
  tonnes: deliveries.tonnes,
  rate: deliveries.rate,
  workerRate: deliveries.workerRate,
  fuel: deliveries.fuel,
};
type Delivery = Pick<typeof deliveries.$inferSelect, keyof typeof recordFields>;
type NewDelivery = Omit<typeof deliveries.$inferInsert, "id" | "ownerId">;

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

function isUuid(value: string | null): value is string {
  return !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function toEntry(record: Delivery) {
  return { id: record.id, date: record.date, zone: record.zone, ...deliveryTotals(record.tonnes, record.fuel, record.rate, record.workerRate) };
}

function readDelivery(value: unknown, legacy = false): NewDelivery | null {
  if (typeof value !== "object" || !value) return null;
  const input = value as Record<string, unknown>;
  const { date, zone, tonnes, fuel } = input;
  const currentRate = RATES.find(item => item.z === zone)?.r;
  if (typeof date !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return null;
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  if (typeof zone !== "string" || !currentRate) return null;
  if (typeof tonnes !== "number" || !Number.isFinite(tonnes) || tonnes <= 0 || tonnes > 1_000_000) return null;
  if (typeof fuel !== "number" || !Number.isFinite(fuel) || fuel < 0 || fuel > 1_000_000_000) return null;
  const delivery = { date, zone, tonnes, fuel, rate: currentRate, workerRate: workerRateForTonnes(tonnes) };
  if (!legacy) return delivery;
  const { id, rate } = input;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof rate !== "number" || !Number.isInteger(rate) || rate <= 0 || rate > 1_000_000) return null;
  return { ...delivery, rate, legacyId: String(id) };
}

async function shareIdFor(ownerId: string) {
  const [link] = await db.select({ id: recordLinks.id }).from(recordLinks).where(eq(recordLinks.ownerId, ownerId));
  return link?.id ?? null;
}

async function respondToShareRequest(request: Request) {
  if (request.method !== "GET") return response({ error: "This link is view-only." }, 405);
  const shareId = request.headers.get("X-Record-Book");
  if (!isUuid(shareId)) return response({ error: "This sharing link is invalid or no longer active." }, 404);
  const rows = await db.select({ delivery: recordFields }).from(recordLinks)
    .leftJoin(deliveries, eq(deliveries.ownerId, recordLinks.ownerId))
    .where(eq(recordLinks.id, shareId)).orderBy(desc(deliveries.date), desc(deliveries.id));
  if (!rows.length) return response({ error: "This sharing link is invalid or no longer active." }, 404);
  return response({ entries: rows.flatMap(({ delivery }) => delivery ? [toEntry(delivery)] : []) });
}

async function respondToOwnerRequest(request: Request, url: URL, ownerId: string) {
  if (url.pathname === "/api/record-link") {
    if (request.method === "POST") {
      await db.insert(recordLinks).values({ ownerId }).onConflictDoNothing({ target: recordLinks.ownerId });
      return response({ shareId: await shareIdFor(ownerId) });
    }
    if (request.method === "DELETE") {
      await db.delete(recordLinks).where(eq(recordLinks.ownerId, ownerId));
      return response({ shareId: null });
    }
    return response({ error: "Method not allowed." }, 405);
  }

  if (request.method === "GET") {
    const [rows, shareId] = await Promise.all([
      db.select(recordFields).from(deliveries).where(eq(deliveries.ownerId, ownerId))
        .orderBy(desc(deliveries.date), desc(deliveries.id)),
      shareIdFor(ownerId),
    ]);
    return response({ entries: rows.map(toEntry), shareId });
  }

  if (request.method === "DELETE" && url.pathname === "/api/records") {
    const id = url.searchParams.get("id");
    if (!isUuid(id)) return response({ error: "Invalid delivery ID." }, 400);
    const [deleted] = await db.delete(deliveries).where(and(eq(deliveries.ownerId, ownerId), eq(deliveries.id, id)))
      .returning({ id: deliveries.id });
    if (!deleted) return response({ error: "That delivery was not found. Refresh to see the latest records." }, 404);
    return response(deleted);
  }

  if (request.method !== "POST") return response({ error: "Method not allowed." }, 405);
  const body: unknown = await request.json().catch(() => null);
  if (url.pathname === "/api/records/import") {
    if (!Array.isArray(body) || !body.length || body.length > 200) {
      return response({ error: "Import between 1 and 200 deliveries at a time." }, 400);
    }
    const batch = [];
    for (const item of body) {
      const delivery = readDelivery(item, true);
      if (!delivery) return response({ error: "An old delivery has invalid values. The browser copy has not been removed." }, 400);
      batch.push({ ...delivery, ownerId });
    }
    await db.insert(deliveries).values(batch).onConflictDoNothing({ target: [deliveries.ownerId, deliveries.legacyId] });
    return response({ success: true });
  }

  const delivery = readDelivery(body);
  if (!delivery) return response({ error: "Enter a valid date, zone, tonnage, and diesel cost." }, 400);
  const [added] = await db.insert(deliveries).values({ ...delivery, ownerId }).returning(recordFields);
  return response(toEntry(added), 201);
}

export default async (request: Request) => {
  const url = new URL(request.url);
  try {
    if (url.pathname === "/api/shared-records") return await respondToShareRequest(request);
    if (request.method !== "GET" && request.headers.get("Origin") !== url.origin) {
      return response({ error: "This request must come from the app." }, 403);
    }
    const user = await getUser();
    if (!user) return response({ error: "Sign in to manage your record book." }, 401);
    if (url.pathname === "/api/records/import" && request.method !== "POST") {
      return response({ error: "Method not allowed." }, 405);
    }
    return await respondToOwnerRequest(request, url, user.id);
  } catch {
    return response({ error: "Could not reach the online record book. Please try again." }, 503);
  }
};

export const config = { path: ["/api/records", "/api/records/import", "/api/record-link", "/api/shared-records"] };
