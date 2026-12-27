import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import type { Db } from "#/db";
import * as schema from "#/db/schema";
import { newId } from "#/lib/ids";
import type { HouseholdCtx } from "#/server/meals.server";

export function testDb(): Db {
	return drizzle(env.DB, { schema });
}

/** A user row with a unique email. */
export async function addUser(db: Db, name = "Test user") {
	const id = newId();
	const now = new Date();
	await db.insert(schema.user).values({
		id,
		name,
		email: `${id.toLowerCase()}@example.com`,
		emailVerified: true,
		createdAt: now,
		updatedAt: now,
	});
	return id;
}

/** A household with an owner and any extra members, as a caller context. */
export async function addHousehold(
	db: Db,
	extraMembers = 0,
): Promise<HouseholdCtx & { memberIds: string[] }> {
	const householdId = newId();
	const now = new Date();
	await db
		.insert(schema.households)
		.values({ id: householdId, name: "Test household", createdAt: now });
	const memberIds: string[] = [];
	for (let i = 0; i <= extraMembers; i++) {
		const userId = await addUser(db, `Member ${i}`);
		await db.insert(schema.householdMembers).values({
			householdId,
			userId,
			role: i === 0 ? "owner" : "member",
			joinedAt: new Date(now.getTime() + i),
		});
		memberIds.push(userId);
	}
	return { householdId, userId: memberIds[0], memberIds };
}

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

/** A session row for a user, as Better Auth would store it. */
export async function addSession(
	db: Db,
	userId: string,
	activeHouseholdId: string | null,
) {
	const id = newId();
	const now = new Date();
	await db.insert(schema.session).values({
		id,
		token: newId(),
		userId,
		activeHouseholdId,
		expiresAt: new Date(now.getTime() + 7 * DAY),
		createdAt: now,
		updatedAt: now,
	});
	return id;
}
