import { createServerFn } from "@tanstack/react-start";
import { getDb } from "#/db";
import {
	listMyHouseholdsIn,
	type MyHousehold,
	resolveActiveHouseholdIn,
} from "#/server/households.server";
import { readSession } from "#/server/session.server";

/** Session summary for route guards, the app shell and the switcher. */
export const getSessionSummary = createServerFn({ method: "GET" }).handler(
	async () => {
		const session = await readSession();
		if (!session) return null;
		const db = getDb();
		const active = await resolveActiveHouseholdIn(db, {
			userId: session.user.id,
			sessionId: session.session.id,
			activeHouseholdId: session.session.activeHouseholdId,
		});
		const households: MyHousehold[] = active
			? await listMyHouseholdsIn(db, session.user.id)
			: [];
		const household =
			households.find((h) => h.id === active?.householdId) ?? null;
		return {
			user: {
				id: session.user.id,
				name: session.user.name,
				email: session.user.email,
				image: session.user.image ?? null,
			},
			household,
			households,
		};
	},
);
