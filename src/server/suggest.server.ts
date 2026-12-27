// Suggest page queries. Like meals.server.ts, each function takes the
// database and the caller's household explicitly, so tests can call them
// without a request.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "#/db";
import * as schema from "#/db/schema";
import type { MealType } from "#/lib/meal-constants";
import {
	rankSuggestions,
	type SuggestScope,
	seededRandom,
} from "#/lib/suggest";
import { type SuggestInput, suggestInput } from "#/lib/suggest-input";
import { type HouseholdCtx, MealInputError } from "#/server/meals.server";

const {
	dishes,
	householdMembers,
	households,
	mealDishes,
	mealEaters,
	meals,
	restaurants,
} = schema;

export type Suggestion = {
	dishId: string;
	name: string;
	/** Most recent meal with this dish in the scope, in ms. */
	lastAt: number;
	lastSource: "home" | "out";
	lastRestaurant: string | null;
	/** Meals of the chosen type with this dish (of any type when fromOtherMeals). */
	timesEaten: number;
	fromOtherMeals: boolean;
};

export type Suggestions = {
	mealType: MealType;
	scope: SuggestScope;
	picks: Suggestion[];
	canShuffle: boolean;
	/** Dishes left out because they were eaten in the last skipDays days. */
	skippedRecent: number;
	skipDays: number;
	/** Household size, so the page can hide the scope toggle for one. */
	memberCount: number;
};

/** Limits a meals query to meals the user ate, for the "me" scope. */
function eaterJoin(scope: SuggestScope, userId: string) {
	return scope === "me"
		? and(eq(mealEaters.mealId, meals.id), eq(mealEaters.userId, userId))
		: undefined;
}

/**
 * Up to 5 dishes for a meal type that the household (or the caller) hasn't
 * had in a while. See rankSuggestions for the rules.
 */
export async function getRecommendationsIn(
	db: Db,
	ctx: HouseholdCtx,
	rawInput: SuggestInput,
	now = new Date(),
): Promise<Suggestions> {
	const parsed = suggestInput.safeParse(rawInput);
	if (!parsed.success) {
		throw new MealInputError(
			parsed.error.issues[0]?.message ?? "Invalid request",
		);
	}
	const { mealType, scope, seed } = parsed.data;
	const { householdId, userId } = ctx;

	const lastAt = sql<number>`max(${meals.eatenAt})`;
	const typeCount = sql<number>`count(distinct case when ${meals.type} = ${mealType} then ${meals.id} end)`;
	const totalCount = sql<number>`count(distinct ${meals.id})`;

	let statsQuery = db
		.select({
			dishId: dishes.id,
			name: dishes.name,
			lastAt,
			typeCount,
			totalCount,
		})
		.from(mealDishes)
		.innerJoin(meals, eq(meals.id, mealDishes.mealId))
		.innerJoin(dishes, eq(dishes.id, mealDishes.dishId))
		.$dynamic();
	const eaters = eaterJoin(scope, userId);
	if (eaters) statsQuery = statsQuery.innerJoin(mealEaters, eaters);

	const [household, members, stats] = await db.batch([
		db
			.select({ skipDays: households.recentSkipDays })
			.from(households)
			.where(eq(households.id, householdId))
			.limit(1),
		db
			.select({ count: sql<number>`count(*)` })
			.from(householdMembers)
			.where(eq(householdMembers.householdId, householdId)),
		statsQuery.where(eq(meals.householdId, householdId)).groupBy(dishes.id),
	]);

	const skipDays = household[0]?.skipDays ?? 7;
	const ranked = rankSuggestions(
		stats.map((r) => ({
			dishId: r.dishId,
			name: r.name,
			lastAt: Number(r.lastAt),
			typeCount: Number(r.typeCount),
			totalCount: Number(r.totalCount),
		})),
		{ now: now.getTime(), skipDays, rng: seededRandom(seed) },
	);

	const last = await latestRows(
		db,
		householdId,
		ranked.picks.map((p) => p.dishId),
		eaterJoin(scope, userId),
	);

	return {
		mealType,
		scope,
		picks: ranked.picks.map((p) => {
			const row = last.get(p.dishId);
			return {
				dishId: p.dishId,
				name: p.name,
				lastAt: p.lastAt,
				lastSource: row?.source ?? "home",
				lastRestaurant: row?.restaurant ?? null,
				timesEaten: p.fromOtherMeals ? p.totalCount : p.typeCount,
				fromOtherMeals: p.fromOtherMeals,
			};
		}),
		canShuffle: ranked.poolSize > ranked.picks.length,
		skippedRecent: ranked.skippedRecent,
		skipDays,
		memberCount: Number(members[0]?.count ?? 0),
	};
}

type LatestRow = {
	source: "home" | "out";
	restaurantId: string | null;
	restaurant: string | null;
};

/** The most recent meal_dishes row for each dish, within the household. */
async function latestRows(
	db: Db,
	householdId: string,
	dishIds: string[],
	eaters?: ReturnType<typeof eaterJoin>,
): Promise<Map<string, LatestRow>> {
	const out = new Map<string, LatestRow>();
	if (dishIds.length === 0) return out;
	let q = db
		.select({
			dishId: mealDishes.dishId,
			source: mealDishes.source,
			restaurantId: mealDishes.restaurantId,
			restaurant: restaurants.name,
		})
		.from(mealDishes)
		.innerJoin(meals, eq(meals.id, mealDishes.mealId))
		.leftJoin(restaurants, eq(restaurants.id, mealDishes.restaurantId))
		.$dynamic();
	if (eaters) q = q.innerJoin(mealEaters, eaters);
	const rows = await q
		.where(
			and(
				eq(meals.householdId, householdId),
				inArray(mealDishes.dishId, dishIds),
			),
		)
		.orderBy(desc(meals.eatenAt), desc(meals.id));
	for (const r of rows) {
		if (!out.has(r.dishId)) {
			out.set(r.dishId, {
				source: r.source,
				restaurantId: r.restaurantId,
				restaurant: r.restaurant,
			});
		}
	}
	return out;
}

export type DishPrefill = {
	dishId: string;
	name: string;
	source: "home" | "out";
	restaurant: { id: string; name: string } | null;
};

/**
 * What Log this puts in the Log meal form: the dish, and Home or Out with the
 * restaurant from the last time the household had it.
 */
export async function getDishPrefillIn(
	db: Db,
	ctx: HouseholdCtx,
	dishId: string,
): Promise<DishPrefill> {
	const [dish] = await db
		.select({ id: dishes.id, name: dishes.name })
		.from(dishes)
		.where(and(eq(dishes.id, dishId), eq(dishes.householdId, ctx.householdId)))
		.limit(1);
	if (!dish) throw new MealInputError("That dish isn't in your household");

	const row = (await latestRows(db, ctx.householdId, [dish.id])).get(dish.id);
	return {
		dishId: dish.id,
		name: dish.name,
		source: row?.source ?? "home",
		restaurant:
			row?.restaurantId && row.restaurant
				? { id: row.restaurantId, name: row.restaurant }
				: null,
	};
}
