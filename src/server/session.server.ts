import { getRequestHeaders } from "@tanstack/react-start/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "#/db";
import * as schema from "#/db/schema";
import { getAuth } from "#/lib/auth";

/** Reads the current session from the request cookies. */
export async function readSession() {
	return getAuth().api.getSession({ headers: getRequestHeaders() });
}

/**
 * For server functions: the signed-in user and their active household, with
 * membership checked. Throws if signed out or not a member.
 */
export async function requireHousehold() {
	const session = await readSession();
	if (!session) throw new Error("Not signed in");
	const householdId = session.session.activeHouseholdId;
	if (!householdId) throw new Error("No active household");
	const [membership] = await getDb()
		.select({ role: schema.householdMembers.role })
		.from(schema.householdMembers)
		.where(
			and(
				eq(schema.householdMembers.householdId, householdId),
				eq(schema.householdMembers.userId, session.user.id),
			),
		)
		.limit(1);
	if (!membership) throw new Error("Not a member of this household");
	return { user: session.user, householdId, role: membership.role };
}
