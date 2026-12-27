// Server functions for the Log meal screen. Each resolves the signed-in
// user and their active household from the session, then calls the query
// functions in meals.server.ts with that household.
import { createServerFn } from "@tanstack/react-start";
import type { z } from "zod";
import { getDb } from "#/db";
import {
	firstIssue,
	logMealInput,
	mealIdInput,
	searchInput,
} from "#/lib/meal-input";
import {
	deleteMealIn,
	getLogMealContextIn,
	type HouseholdCtx,
	saveMeal,
	searchDishesIn,
	searchRestaurantsIn,
} from "#/server/meals.server";
import { requireHousehold } from "#/server/session.server";

/** Validates with a schema, throwing a plain message instead of zod's JSON. */
function parseWith<S extends z.ZodType>(schema: S) {
	return (data: unknown): z.output<S> => {
		const result = schema.safeParse(data);
		if (!result.success) throw new Error(firstIssue(result.error));
		return result.data;
	};
}

async function householdCtx(): Promise<HouseholdCtx> {
	const { user, householdId } = await requireHousehold();
	return { householdId, userId: user.id };
}

export const getLogMealContext = createServerFn({ method: "GET" }).handler(
	async () => getLogMealContextIn(getDb(), await householdCtx()),
);

export const searchDishes = createServerFn({ method: "GET" })
	.validator(parseWith(searchInput))
	.handler(async ({ data }) =>
		searchDishesIn(getDb(), await householdCtx(), data.prefix),
	);

export const searchRestaurants = createServerFn({ method: "GET" })
	.validator(parseWith(searchInput))
	.handler(async ({ data }) =>
		searchRestaurantsIn(getDb(), await householdCtx(), data.prefix),
	);

export const logMeal = createServerFn({ method: "POST" })
	.validator(parseWith(logMealInput))
	.handler(async ({ data }) => saveMeal(getDb(), await householdCtx(), data));

export const deleteMeal = createServerFn({ method: "POST" })
	.validator(parseWith(mealIdInput))
	.handler(async ({ data }) => {
		await deleteMealIn(getDb(), await householdCtx(), data.mealId);
		return { ok: true as const };
	});
