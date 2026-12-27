import { getRequestHeaders } from "@tanstack/react-start/server";
import { getDb } from "#/db";
import { getAuth } from "#/lib/auth";
import {
	type MemberCtx,
	resolveActiveHouseholdIn,
	type SessionCtx,
} from "#/server/households.server";

/** Reads the current session from the request cookies. */
export async function readSession() {
	return getAuth().api.getSession({ headers: getRequestHeaders() });
}

/** For server functions: the signed-in person and their session. */
export async function requireSession(): Promise<
	SessionCtx & {
		user: NonNullable<Awaited<ReturnType<typeof readSession>>>["user"];
	}
> {
	const session = await readSession();
	if (!session) throw new Error("Not signed in");
	return {
		user: session.user,
		userId: session.user.id,
		sessionId: session.session.id,
	};
}

/**
 * For server functions: the signed-in user and their active household, with
 * membership checked. If the session points at a household they have left,
 * it moves to their earliest one. Throws if signed out or in no household.
 */
export async function requireHousehold(): Promise<
	MemberCtx & {
		user: NonNullable<Awaited<ReturnType<typeof readSession>>>["user"];
	}
> {
	const session = await readSession();
	if (!session) throw new Error("Not signed in");
	const ctx = { userId: session.user.id, sessionId: session.session.id };
	const active = await resolveActiveHouseholdIn(getDb(), {
		...ctx,
		activeHouseholdId: session.session.activeHouseholdId,
	});
	if (!active) throw new Error("No active household");
	return { ...ctx, ...active, user: session.user };
}
