// Meal logging queries. Each function takes the database and the caller's
// household explicitly, so tests can call them without a request. Server
// functions in meals.ts resolve the household from the session first.
import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	lt,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "#/db";
import * as schema from "#/db/schema";
import { newId } from "#/lib/ids";
import { SEARCH_LIMIT } from "#/lib/meal-constants";
import { type LogMealInput, logMealInput } from "#/lib/meal-input";
import { normalizeName, prefixUpperBound } from "#/lib/normalize";

const {
	dishes,
	householdMembers,
	mealDishes,
	mealEaters,
	meals,
	restaurants,
	user,
} = schema;

export type HouseholdCtx = { householdId: string; userId: string };

/** A request that can't be saved as sent, with a message for the person. */
export class MealInputError extends Error {
	override name = "MealInputError";
}

export type NameMatch = {
	id: string;
	name: string;
	/** Distinct meals the dish was in, or meals eaten at the restaurant. */
	count: number;
	lastAt: number | null;
};

// ---------------------------------------------------------------------------
// Autocomplete

function prefixFilter(
	column: typeof dishes.normalizedName | typeof restaurants.normalizedName,
	prefix: string,
): SQL | undefined {
	const q = normalizeName(prefix);
	if (!q) return undefined;
	return and(gte(column, q), lt(column, prefixUpperBound(q)));
}

function toMatches(
	rows: { id: string; name: string; count: number; lastAt: number | null }[],
): NameMatch[] {
	return rows.map((r) => ({
		id: r.id,
		name: r.name,
		count: Number(r.count),
		lastAt: r.lastAt === null ? null : Number(r.lastAt),
	}));
}

/**
 * Dishes in the household whose normalized name starts with `prefix`, most
 * eaten first, then most recent, then by name. An empty prefix returns the
 * most eaten dishes.
 */
export async function searchDishesIn(
	db: Db,
	ctx: HouseholdCtx,
	prefix: string,
): Promise<NameMatch[]> {
	const count = sql<number>`count(distinct ${mealDishes.mealId})`;
	const lastAt = sql<number | null>`max(${meals.eatenAt})`;
	const rows = await db
		.select({ id: dishes.id, name: dishes.name, count, lastAt })
		.from(dishes)
		.leftJoin(mealDishes, eq(mealDishes.dishId, dishes.id))
		.leftJoin(meals, eq(meals.id, mealDishes.mealId))
		.where(
			and(
				eq(dishes.householdId, ctx.householdId),
				prefixFilter(dishes.normalizedName, prefix),
			),
		)
		.groupBy(dishes.id)
		.orderBy(desc(count), sql`${lastAt} desc nulls last`, asc(dishes.name))
		.limit(SEARCH_LIMIT);
	return toMatches(rows);
}

/** Same as searchDishesIn, for restaurants, counting meals eaten there. */
export async function searchRestaurantsIn(
	db: Db,
	ctx: HouseholdCtx,
	prefix: string,
): Promise<NameMatch[]> {
	const count = sql<number>`count(distinct ${mealDishes.mealId})`;
	const lastAt = sql<number | null>`max(${meals.eatenAt})`;
	const rows = await db
		.select({ id: restaurants.id, name: restaurants.name, count, lastAt })
		.from(restaurants)
		.leftJoin(mealDishes, eq(mealDishes.restaurantId, restaurants.id))
		.leftJoin(meals, eq(meals.id, mealDishes.mealId))
		.where(
			and(
				eq(restaurants.householdId, ctx.householdId),
				prefixFilter(restaurants.normalizedName, prefix),
			),
		)
		.groupBy(restaurants.id)
		.orderBy(desc(count), sql`${lastAt} desc nulls last`, asc(restaurants.name))
		.limit(SEARCH_LIMIT);
	return toMatches(rows);
}

// ---------------------------------------------------------------------------
// Saving

type ResolvedDish = {
	normalizedName: string;
	/** Display name for a dish this save may create. */
	newName?: string;
	source: "home" | "out";
	restaurant?: { normalizedName: string; newName?: string };
};

/**
 * Saves a meal with its dishes and eaters in one D1 batch, which D1 runs as a
 * single transaction. New dish and restaurant names are created, and names
 * that already exist (ignoring case and spacing) are reused.
 */
export async function saveMeal(
	db: Db,
	ctx: HouseholdCtx,
	rawInput: LogMealInput,
	now = new Date(),
): Promise<{ mealId: string }> {
	const parsed = logMealInput.safeParse(rawInput);
	if (!parsed.success) {
		throw new MealInputError(parsed.error.issues[0]?.message ?? "Invalid meal");
	}
	const input = parsed.data;
	const { householdId } = ctx;

	const dishIds = unique(input.dishes.flatMap((d) => d.dishId ?? []));
	const restaurantIds = unique(
		input.dishes.flatMap((d) => d.restaurantId ?? []),
	);
	const eaterIds = unique(input.eaterIds);

	// One round trip checks that every id belongs to this household.
	const [knownDishes, knownRestaurants, members] = await db.batch([
		db
			.select({ id: dishes.id, normalizedName: dishes.normalizedName })
			.from(dishes)
			.where(
				and(
					eq(dishes.householdId, householdId),
					inArray(dishes.id, dishIds.length ? dishIds : [""]),
				),
			),
		db
			.select({
				id: restaurants.id,
				normalizedName: restaurants.normalizedName,
			})
			.from(restaurants)
			.where(
				and(
					eq(restaurants.householdId, householdId),
					inArray(restaurants.id, restaurantIds.length ? restaurantIds : [""]),
				),
			),
		db
			.select({ userId: householdMembers.userId })
			.from(householdMembers)
			.where(
				and(
					eq(householdMembers.householdId, householdId),
					inArray(householdMembers.userId, eaterIds),
				),
			),
	]);

	const dishNameById = new Map(
		knownDishes.map((d) => [d.id, d.normalizedName]),
	);
	const restaurantNameById = new Map(
		knownRestaurants.map((r) => [r.id, r.normalizedName]),
	);
	if (dishNameById.size !== dishIds.length) {
		throw new MealInputError("A dish in this meal isn't in your household");
	}
	if (restaurantNameById.size !== restaurantIds.length) {
		throw new MealInputError(
			"A restaurant in this meal isn't in your household",
		);
	}
	if (members.length !== eaterIds.length) {
		throw new MealInputError(
			"Everyone who ate has to be a member of your household",
		);
	}

	// Everything is keyed by normalized name from here, so a dish picked from
	// the list and the same dish typed again count once.
	const resolved: ResolvedDish[] = [];
	const seen = new Set<string>();
	for (const d of input.dishes) {
		const fromId = d.dishId ? dishNameById.get(d.dishId) : undefined;
		const normalizedName = fromId ?? normalizeName(d.name ?? "");
		if (seen.has(normalizedName)) continue;
		seen.add(normalizedName);

		let restaurant: ResolvedDish["restaurant"];
		if (d.source === "out") {
			if (d.restaurantId) {
				restaurant = {
					normalizedName: restaurantNameById.get(d.restaurantId) as string,
				};
			} else if (d.restaurantName) {
				restaurant = {
					normalizedName: normalizeName(d.restaurantName),
					newName: d.restaurantName,
				};
			}
		}
		resolved.push({
			normalizedName,
			newName: fromId ? undefined : d.name,
			source: d.source,
			restaurant,
		});
	}

	const newDishes = new Map<string, string>();
	const newRestaurants = new Map<string, string>();
	for (const d of resolved) {
		if (d.newName && !newDishes.has(d.normalizedName)) {
			newDishes.set(d.normalizedName, d.newName);
		}
		const r = d.restaurant;
		if (r?.newName && !newRestaurants.has(r.normalizedName)) {
			newRestaurants.set(r.normalizedName, r.newName);
		}
	}

	const mealId = newId();
	const writes: BatchItem<"sqlite">[] = [];

	if (newDishes.size) {
		writes.push(
			db
				.insert(dishes)
				.values(
					[...newDishes].map(([normalizedName, name]) => ({
						id: newId(),
						householdId,
						name,
						normalizedName,
						createdAt: now,
					})),
				)
				// Someone may have added the same name a moment ago: keep theirs.
				.onConflictDoNothing(),
		);
	}
	if (newRestaurants.size) {
		writes.push(
			db
				.insert(restaurants)
				.values(
					[...newRestaurants].map(([normalizedName, name]) => ({
						id: newId(),
						householdId,
						name,
						normalizedName,
						createdAt: now,
					})),
				)
				.onConflictDoNothing(),
		);
	}

	writes.push(
		db.insert(meals).values({
			id: mealId,
			householdId,
			type: input.type,
			eatenAt: new Date(input.eatenAt),
			loggedBy: ctx.userId,
			createdAt: now,
		}),
	);

	writes.push(
		db.insert(mealDishes).values(
			resolved.map((d) => ({
				id: newId(),
				mealId,
				// Looked up by name inside the batch, so the id is right whether
				// this save or an earlier one created the row.
				dishId: sql`(select ${dishes.id} from ${dishes} where ${dishes.householdId} = ${householdId} and ${dishes.normalizedName} = ${d.normalizedName})`,
				source: d.source,
				restaurantId: d.restaurant
					? sql`(select ${restaurants.id} from ${restaurants} where ${restaurants.householdId} = ${householdId} and ${restaurants.normalizedName} = ${d.restaurant.normalizedName})`
					: null,
			})),
		),
	);

	writes.push(
		db
			.insert(mealEaters)
			.values(eaterIds.map((userId) => ({ mealId, userId }))),
	);

	await db.batch(writes as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
	return { mealId };
}

/** Deletes a meal and its dish and eater rows. Dishes and restaurants stay. */
export async function deleteMealIn(
	db: Db,
	ctx: HouseholdCtx,
	mealId: string,
): Promise<void> {
	const [meal] = await db
		.select({ id: meals.id })
		.from(meals)
		.where(and(eq(meals.id, mealId), eq(meals.householdId, ctx.householdId)))
		.limit(1);
	if (!meal) throw new MealInputError("That meal isn't in your household");

	await db.batch([
		db.delete(mealDishes).where(eq(mealDishes.mealId, mealId)),
		db.delete(mealEaters).where(eq(mealEaters.mealId, mealId)),
		db
			.delete(meals)
			.where(and(eq(meals.id, mealId), eq(meals.householdId, ctx.householdId))),
	]);
}

// ---------------------------------------------------------------------------
// Log meal screen data

export type Member = {
	id: string;
	name: string;
	email: string;
	image: string | null;
};

export type RecentMeal = {
	id: string;
	type: schema.MealType;
	eatenAt: number;
	dishes: { name: string; source: "home" | "out"; restaurant: string | null }[];
};

/** Household members (for Who ate) and the 5 most recent meals. */
export async function getLogMealContextIn(
	db: Db,
	ctx: HouseholdCtx,
	recentLimit = 5,
): Promise<{ members: Member[]; recentMeals: RecentMeal[] }> {
	const [memberRows, mealRows] = await db.batch([
		db
			.select({
				id: user.id,
				name: user.name,
				email: user.email,
				image: user.image,
			})
			.from(householdMembers)
			.innerJoin(user, eq(user.id, householdMembers.userId))
			.where(eq(householdMembers.householdId, ctx.householdId))
			.orderBy(asc(householdMembers.joinedAt)),
		db
			.select({ id: meals.id, type: meals.type, eatenAt: meals.eatenAt })
			.from(meals)
			.where(eq(meals.householdId, ctx.householdId))
			.orderBy(desc(meals.eatenAt), desc(meals.id))
			.limit(recentLimit),
	]);

	const mealIds = mealRows.map((m) => m.id);
	const dishRows = mealIds.length
		? await db
				.select({
					mealId: mealDishes.mealId,
					name: dishes.name,
					source: mealDishes.source,
					restaurant: restaurants.name,
				})
				.from(mealDishes)
				.innerJoin(dishes, eq(dishes.id, mealDishes.dishId))
				.leftJoin(restaurants, eq(restaurants.id, mealDishes.restaurantId))
				.where(inArray(mealDishes.mealId, mealIds))
				.orderBy(sql`meal_dishes.rowid`)
		: [];

	const byMeal = new Map<string, RecentMeal["dishes"]>();
	for (const row of dishRows) {
		const list = byMeal.get(row.mealId) ?? [];
		list.push({
			name: row.name,
			source: row.source,
			restaurant: row.restaurant,
		});
		byMeal.set(row.mealId, list);
	}

	return {
		members: memberRows.map((m) => ({ ...m, image: m.image ?? null })),
		recentMeals: mealRows.map((m) => ({
			id: m.id,
			type: m.type,
			eatenAt: m.eatenAt.getTime(),
			dishes: byMeal.get(m.id) ?? [],
		})),
	};
}

function unique<T>(items: T[]): T[] {
	return [...new Set(items)];
}
