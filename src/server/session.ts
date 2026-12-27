import { createServerFn } from "@tanstack/react-start";
import { and, eq } from "drizzle-orm";
import { getDb } from "#/db";
import * as schema from "#/db/schema";
import { readSession } from "#/server/session.server";

/** Session summary for route guards and the app shell. */
export const getSessionSummary = createServerFn({ method: "GET" }).handler(
	async () => {
		const session = await readSession();
		if (!session) return null;
		const householdId = session.session.activeHouseholdId ?? null;
		let household: { id: string; name: string } | null = null;
		if (householdId) {
			const [row] = await getDb()
				.select({ id: schema.households.id, name: schema.households.name })
				.from(schema.households)
				.innerJoin(
					schema.householdMembers,
					eq(schema.householdMembers.householdId, schema.households.id),
				)
				.where(
					and(
						eq(schema.households.id, householdId),
						eq(schema.householdMembers.userId, session.user.id),
					),
				)
				.limit(1);
			household = row ?? null;
		}
		return {
			user: {
				id: session.user.id,
				name: session.user.name,
				email: session.user.email,
				image: session.user.image ?? null,
			},
			household,
		};
	},
);
