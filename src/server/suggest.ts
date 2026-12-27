// Server functions for the Suggest page and Log this. Each resolves the
// signed-in user and their active household from the session first.
import { createServerFn } from "@tanstack/react-start";
import type { z } from "zod";
import { getDb } from "#/db";
import { firstIssue } from "#/lib/meal-input";
import { dishIdInput, suggestInput } from "#/lib/suggest-input";
import { requireHousehold } from "#/server/session.server";
import {
	getDishPrefillIn,
	getRecommendationsIn,
} from "#/server/suggest.server";

function parseWith<S extends z.ZodType>(schema: S) {
	return (data: unknown): z.output<S> => {
		const result = schema.safeParse(data);
		if (!result.success) throw new Error(firstIssue(result.error));
		return result.data;
	};
}

async function householdCtx() {
	const { user, householdId } = await requireHousehold();
	return { householdId, userId: user.id };
}

export const getRecommendations = createServerFn({ method: "GET" })
	.validator(parseWith(suggestInput))
	.handler(async ({ data }) =>
		getRecommendationsIn(getDb(), await householdCtx(), data),
	);

export const getDishPrefill = createServerFn({ method: "GET" })
	.validator(parseWith(dishIdInput))
	.handler(async ({ data }) =>
		getDishPrefillIn(getDb(), await householdCtx(), data.dishId),
	);
