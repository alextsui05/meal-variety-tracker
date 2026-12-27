// Server functions for the Household page, invite links and the switcher.
// Each resolves the signed-in person from the session, then calls the query
// functions in households.server.ts.
import { createServerFn } from "@tanstack/react-start";
import type { z } from "zod";
import { getDb } from "#/db";
import {
	householdIdInput,
	householdNameInput,
	inviteIdInput,
	memberInput,
	tokenInput,
} from "#/lib/household-input";
import { firstIssue } from "#/lib/meal-input";
import {
	acceptInviteIn,
	createInviteIn,
	getHouseholdIn,
	getInviteIn,
	leaveHouseholdIn,
	makeOwnerIn,
	removeMemberIn,
	renameHouseholdIn,
	revokeInviteIn,
	setActiveHouseholdIn,
} from "#/server/households.server";
import { requireHousehold, requireSession } from "#/server/session.server";

/** Validates with a schema, throwing a plain message instead of zod's JSON. */
function parseWith<S extends z.ZodType>(schema: S) {
	return (data: unknown): z.output<S> => {
		const result = schema.safeParse(data);
		if (!result.success) throw new Error(firstIssue(result.error));
		return result.data;
	};
}

const ok = { ok: true as const };

export const getHousehold = createServerFn({ method: "GET" }).handler(
	async () => getHouseholdIn(getDb(), await requireHousehold()),
);

export const renameHousehold = createServerFn({ method: "POST" })
	.validator(parseWith(householdNameInput))
	.handler(async ({ data }) => {
		await renameHouseholdIn(getDb(), await requireHousehold(), data.name);
		return ok;
	});

export const createInvite = createServerFn({ method: "POST" }).handler(
	async () => createInviteIn(getDb(), await requireHousehold()),
);

export const revokeInvite = createServerFn({ method: "POST" })
	.validator(parseWith(inviteIdInput))
	.handler(async ({ data }) => {
		await revokeInviteIn(getDb(), await requireHousehold(), data.inviteId);
		return ok;
	});

export const makeOwner = createServerFn({ method: "POST" })
	.validator(parseWith(memberInput))
	.handler(async ({ data }) => {
		await makeOwnerIn(getDb(), await requireHousehold(), data.userId);
		return ok;
	});

export const removeMember = createServerFn({ method: "POST" })
	.validator(parseWith(memberInput))
	.handler(async ({ data }) => {
		await removeMemberIn(getDb(), await requireHousehold(), data.userId);
		return ok;
	});

export const leaveHousehold = createServerFn({ method: "POST" }).handler(
	async () => leaveHouseholdIn(getDb(), await requireHousehold()),
);

export const setActiveHousehold = createServerFn({ method: "POST" })
	.validator(parseWith(householdIdInput))
	.handler(async ({ data }) => {
		await setActiveHouseholdIn(
			getDb(),
			await requireSession(),
			data.householdId,
		);
		return ok;
	});

// The two invite functions aren't scoped to the active household: the token
// is what lets the person in.
export const getInvite = createServerFn({ method: "GET" })
	.validator(parseWith(tokenInput))
	.handler(async ({ data }) =>
		getInviteIn(getDb(), await requireSession(), data.token),
	);

export const acceptInvite = createServerFn({ method: "POST" })
	.validator(parseWith(tokenInput))
	.handler(async ({ data }) =>
		acceptInviteIn(getDb(), await requireSession(), data.token),
	);
