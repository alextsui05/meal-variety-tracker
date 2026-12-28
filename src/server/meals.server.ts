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
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "#/db";
import * as schema from "#/db/schema";
import { newId } from "#/lib/ids";
import { SEARCH_LIMIT } from "#/lib/meal-constants";
import {
	HISTORY_PAGE_SIZE,
	type ListMealsInput,
	type LogMealInput,
	listMealsInput,
	logMealInput,
	type UpdateMealInput,
	updateMealInput,
} from "#/lib/meal-input";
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
// Saving and editing

type ResolvedDish = {
	normalizedName: string;
	/** Display name for a dish this save may create. */
	newName?: string;
	source: "home" | "out";
	restaurant?: { normalizedName: string; newName?: string };
};

type ResolvedMeal = {
	dishes: ResolvedDish[];
	eaterIds: string[];
	newDishes: Map<string, string>;
	newRestaurants: Map<string, string>;
};

/**
 * Checks that every id in a meal belongs to the household, then turns its
 * dishes into normalized names. Logging and editing share this, so name reuse
 * and the household checks are the same for both.
 *
 * When editing (`mealId` set), the meal itself must be in the household, and
 * someone who already ate it may stay ticked even if they've left since.
 */
async function resolveMeal(
	db: Db,
	householdId: string,
	input: z.output<typeof logMealInput>,
	mealId?: string,
): Promise<ResolvedMeal> {
	const dishIds = unique(input.dishes.flatMap((d) => d.dishId ?? []));
	const restaurantIds = unique(
		input.dishes.flatMap((d) => d.restaurantId ?? []),
	);
	const eaterIds = unique(input.eaterIds);

	// One round trip checks that every id belongs to this household.
	const [knownDishes, knownRestaurants, members, existing, pastEaters] =
		await db.batch([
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
						inArray(
							restaurants.id,
							restaurantIds.length ? restaurantIds : [""],
						),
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
			db
				.select({ id: meals.id })
				.from(meals)
				.where(
					and(eq(meals.id, mealId ?? ""), eq(meals.householdId, householdId)),
				)
				.limit(1),
			db
				.select({ userId: mealEaters.userId })
				.from(mealEaters)
				.innerJoin(meals, eq(meals.id, mealEaters.mealId))
				.where(
					and(
						eq(mealEaters.mealId, mealId ?? ""),
						eq(meals.householdId, householdId),
					),
				),
		]);

	if (mealId && existing.length === 0) {
		throw new MealInputError("That meal isn't in your household");
	}

	const dishNameById = new Map(
		knownDishes.map((d) => [d.id, d.normalizedName]),
	);
	const restaurantNameById = new Map(
		knownRestaurants.map((r) => [r.id, r.normalizedName]),
	);
	if (dishNameById.size !== dishIds.length) {
		throw new MealInputError(
			"A dish in this meal was renamed or merged since you opened it. Remove it and pick it again.",
		);
	}
	if (restaurantNameById.size !== restaurantIds.length) {
		throw new MealInputError(
			"A restaurant in this meal was renamed or merged since you opened it. Pick it again.",
		);
	}
	const allowedEaters = new Set([
		...members.map((m) => m.userId),
		...pastEaters.map((e) => e.userId),
	]);
	if (!eaterIds.every((id) => allowedEaters.has(id))) {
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

	return { dishes: resolved, eaterIds, newDishes, newRestaurants };
}

/** Inserts for dish and restaurant names the meal introduces. */
function newNameWrites(
	db: Db,
	householdId: string,
	meal: ResolvedMeal,
	now: Date,
): BatchItem<"sqlite">[] {
	const writes: BatchItem<"sqlite">[] = [];
	if (meal.newDishes.size) {
		writes.push(
			db
				.insert(dishes)
				.values(
					[...meal.newDishes].map(([normalizedName, name]) => ({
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
	if (meal.newRestaurants.size) {
		writes.push(
			db
				.insert(restaurants)
				.values(
					[...meal.newRestaurants].map(([normalizedName, name]) => ({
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
	return writes;
}

/** Inserts the meal's dish and eater rows. */
function rowWrites(
	db: Db,
	householdId: string,
	mealId: string,
	meal: ResolvedMeal,
): BatchItem<"sqlite">[] {
	return [
		db.insert(mealDishes).values(
			meal.dishes.map((d) => ({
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
		db
			.insert(mealEaters)
			.values(meal.eaterIds.map((userId) => ({ mealId, userId }))),
	];
}

function runBatch(db: Db, writes: BatchItem<"sqlite">[]) {
	return db.batch(writes as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
}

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
	const resolved = await resolveMeal(db, householdId, input);

	const mealId = newId();
	await runBatch(db, [
		...newNameWrites(db, householdId, resolved, now),
		db.insert(meals).values({
			id: mealId,
			householdId,
			type: input.type,
			eatenAt: new Date(input.eatenAt),
			loggedBy: ctx.userId,
			createdAt: now,
		}),
		...rowWrites(db, householdId, mealId, resolved),
	]);
	return { mealId };
}

/**
 * Rewrites a meal's type, time, dishes and eaters in one D1 batch. Who logged
 * it and when stay as they were. The dish and eater rows are replaced rather
 * than diffed, which keeps them in the order the form shows. If the meal is
 * deleted between the check and the write, the dish insert fails its foreign
 * key and the whole batch rolls back.
 */
export async function updateMealIn(
	db: Db,
	ctx: HouseholdCtx,
	rawInput: UpdateMealInput,
	now = new Date(),
): Promise<void> {
	const parsed = updateMealInput.safeParse(rawInput);
	if (!parsed.success) {
		throw new MealInputError(parsed.error.issues[0]?.message ?? "Invalid meal");
	}
	const { mealId, ...input } = parsed.data;
	const { householdId } = ctx;
	const resolved = await resolveMeal(db, householdId, input, mealId);

	await runBatch(db, [
		...newNameWrites(db, householdId, resolved, now),
		db
			.update(meals)
			.set({ type: input.type, eatenAt: new Date(input.eatenAt) })
			.where(and(eq(meals.id, mealId), eq(meals.householdId, householdId))),
		db.delete(mealDishes).where(eq(mealDishes.mealId, mealId)),
		db.delete(mealEaters).where(eq(mealEaters.mealId, mealId)),
		...rowWrites(db, householdId, mealId, resolved),
	]);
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

// ---------------------------------------------------------------------------
// History

export type HistoryDish = {
	dishId: string;
	name: string;
	source: "home" | "out";
	restaurantId: string | null;
	restaurant: string | null;
};

export type HistoryMeal = {
	id: string;
	type: schema.MealType;
	eatenAt: number;
	loggedBy: string;
	dishes: HistoryDish[];
	eaters: { id: string; name: string }[];
};

export type MealPage = {
	meals: HistoryMeal[];
	/** Pass back as cursor for the next page; null on the last page. */
	nextCursor: string | null;
	/** Current members, so the page can tell when everyone ate. */
	memberIds: string[];
	/** The dish being filtered on, when there is one. */
	dish: { id: string; name: string } | null;
	/** The restaurant being filtered on, when there is one. */
	restaurant: { id: string; name: string } | null;
};

/** The cursor is the last meal's eaten_at and id, as "<ms>.<id>". */
export function encodeCursor(meal: { eatenAt: number; id: string }): string {
	return `${meal.eatenAt}.${meal.id}`;
}

export function decodeCursor(cursor: string): { eatenAt: number; id: string } {
	const dot = cursor.indexOf(".");
	const eatenAt = Number(cursor.slice(0, dot));
	const id = cursor.slice(dot + 1);
	if (dot < 1 || !Number.isSafeInteger(eatenAt) || !id) {
		throw new MealInputError("That page link isn't valid");
	}
	return { eatenAt, id };
}

/** Dishes and eaters for a set of meals, in saved order. */
async function mealDetails(db: Db, mealIds: string[]) {
	if (mealIds.length === 0) {
		return {
			dishesByMeal: new Map<string, HistoryDish[]>(),
			eatersByMeal: new Map<string, HistoryMeal["eaters"]>(),
		};
	}
	// Two queries rather than one batch: batched results are keyed by column
	// name, so the dish and restaurant "name" columns would collide.
	const [dishRows, eaterRows] = await Promise.all([
		db
			.select({
				mealId: mealDishes.mealId,
				dishId: mealDishes.dishId,
				name: dishes.name,
				source: mealDishes.source,
				restaurantId: mealDishes.restaurantId,
				restaurant: restaurants.name,
			})
			.from(mealDishes)
			.innerJoin(dishes, eq(dishes.id, mealDishes.dishId))
			.leftJoin(restaurants, eq(restaurants.id, mealDishes.restaurantId))
			.where(inArray(mealDishes.mealId, mealIds))
			.orderBy(sql`meal_dishes.rowid`),
		db
			.select({ mealId: mealEaters.mealId, id: user.id, name: user.name })
			.from(mealEaters)
			.innerJoin(user, eq(user.id, mealEaters.userId))
			.where(inArray(mealEaters.mealId, mealIds))
			.orderBy(asc(user.name)),
	]);

	const dishesByMeal = new Map<string, HistoryDish[]>();
	for (const { mealId, ...dish } of dishRows) {
		const list = dishesByMeal.get(mealId) ?? [];
		list.push(dish);
		dishesByMeal.set(mealId, list);
	}
	const eatersByMeal = new Map<string, HistoryMeal["eaters"]>();
	for (const { mealId, ...eater } of eaterRows) {
		const list = eatersByMeal.get(mealId) ?? [];
		list.push(eater);
		eatersByMeal.set(mealId, list);
	}
	return { dishesByMeal, eatersByMeal };
}

type MealRow = {
	id: string;
	type: schema.MealType;
	eatenAt: Date;
	loggedBy: string;
};

async function withDetails(db: Db, rows: MealRow[]): Promise<HistoryMeal[]> {
	const { dishesByMeal, eatersByMeal } = await mealDetails(
		db,
		rows.map((m) => m.id),
	);
	return rows.map((m) => ({
		id: m.id,
		type: m.type,
		eatenAt: m.eatenAt.getTime(),
		loggedBy: m.loggedBy,
		dishes: dishesByMeal.get(m.id) ?? [],
		eaters: eatersByMeal.get(m.id) ?? [],
	}));
}

/**
 * One page of the household's meals, newest first, optionally only one meal
 * type, only meals with a given dish, Home or Out and restaurant, only meals
 * the caller ate, or only meals before a time.
 */
export async function listMealsIn(
	db: Db,
	ctx: HouseholdCtx,
	rawInput: ListMealsInput,
	pageSize = HISTORY_PAGE_SIZE,
): Promise<MealPage> {
	const parsed = listMealsInput.safeParse(rawInput);
	if (!parsed.success) {
		throw new MealInputError(
			parsed.error.issues[0]?.message ?? "Invalid filter",
		);
	}
	const input = parsed.data;
	const { householdId } = ctx;
	const cursor = input.cursor ? decodeCursor(input.cursor) : undefined;

	const filters: (SQL | undefined)[] = [eq(meals.householdId, householdId)];
	if (input.type) filters.push(eq(meals.type, input.type));
	// Dish, Home or Out and restaurant all have to match the same dish of the
	// meal: "ramen, eaten out" is a meal with ramen that was eaten out, not a
	// meal with ramen and some other eat-out dish. A mixed meal shows under
	// both Home and Out.
	const dishConds: SQL[] = [];
	if (input.dishId) dishConds.push(eq(mealDishes.dishId, input.dishId));
	if (input.source) dishConds.push(eq(mealDishes.source, input.source));
	if (input.restaurantId) {
		dishConds.push(eq(mealDishes.restaurantId, input.restaurantId));
	}
	if (dishConds.length) {
		filters.push(
			sql`exists (select 1 from ${mealDishes} where ${mealDishes.mealId} = ${meals.id} and ${and(...dishConds)})`,
		);
	}
	if (input.before !== undefined) {
		filters.push(lt(meals.eatenAt, new Date(input.before)));
	}
	if (input.mine) {
		filters.push(
			sql`exists (select 1 from ${mealEaters} where ${mealEaters.mealId} = ${meals.id} and ${mealEaters.userId} = ${ctx.userId})`,
		);
	}
	if (cursor) {
		const at = new Date(cursor.eatenAt);
		filters.push(
			or(
				lt(meals.eatenAt, at),
				and(eq(meals.eatenAt, at), lt(meals.id, cursor.id)),
			),
		);
	}

	const [rows, memberRows, dishRows, restaurantRows] = await db.batch([
		db
			.select({
				id: meals.id,
				type: meals.type,
				eatenAt: meals.eatenAt,
				loggedBy: meals.loggedBy,
			})
			.from(meals)
			.where(and(...filters))
			.orderBy(desc(meals.eatenAt), desc(meals.id))
			.limit(pageSize + 1),
		db
			.select({ userId: householdMembers.userId })
			.from(householdMembers)
			.where(eq(householdMembers.householdId, householdId)),
		db
			.select({ id: dishes.id, name: dishes.name })
			.from(dishes)
			.where(
				and(
					eq(dishes.id, input.dishId ?? ""),
					eq(dishes.householdId, householdId),
				),
			)
			.limit(1),
		db
			.select({ id: restaurants.id, name: restaurants.name })
			.from(restaurants)
			.where(
				and(
					eq(restaurants.id, input.restaurantId ?? ""),
					eq(restaurants.householdId, householdId),
				),
			)
			.limit(1),
	]);

	if (input.dishId && dishRows.length === 0) {
		throw new MealInputError(
			"That dish isn't in your household. It may have been merged into another dish.",
		);
	}
	if (input.restaurantId && restaurantRows.length === 0) {
		throw new MealInputError(
			"That restaurant isn't in your household. It may have been merged into another one.",
		);
	}

	const page = rows.slice(0, pageSize);
	const last = page.at(-1);
	return {
		meals: await withDetails(db, page),
		nextCursor:
			rows.length > pageSize && last
				? encodeCursor({ eatenAt: last.eatenAt.getTime(), id: last.id })
				: null,
		memberIds: memberRows.map((m) => m.userId),
		dish: dishRows[0] ?? null,
		restaurant: restaurantRows[0] ?? null,
	};
}

export type MealForEdit = {
	meal: HistoryMeal;
	/**
	 * Who can be ticked under Who ate: current members, then anyone who ate
	 * this meal but has left the household since.
	 */
	people: Member[];
};

/** One meal with everything the edit form needs. */
export async function getMealIn(
	db: Db,
	ctx: HouseholdCtx,
	mealId: string,
): Promise<MealForEdit> {
	const [rows, memberRows] = await db.batch([
		db
			.select({
				id: meals.id,
				type: meals.type,
				eatenAt: meals.eatenAt,
				loggedBy: meals.loggedBy,
			})
			.from(meals)
			.where(and(eq(meals.id, mealId), eq(meals.householdId, ctx.householdId)))
			.limit(1),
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
	]);
	if (rows.length === 0) {
		throw new MealInputError("That meal isn't in this household");
	}
	const [meal] = await withDetails(db, rows);

	const people: Member[] = memberRows.map((m) => ({
		...m,
		image: m.image ?? null,
	}));
	const memberIds = new Set(people.map((p) => p.id));
	const formerIds = meal.eaters
		.map((e) => e.id)
		.filter((id) => !memberIds.has(id));
	if (formerIds.length) {
		const former = await db
			.select({
				id: user.id,
				name: user.name,
				email: user.email,
				image: user.image,
			})
			.from(user)
			.where(inArray(user.id, formerIds));
		people.push(...former.map((m) => ({ ...m, image: m.image ?? null })));
	}
	return { meal, people };
}

function unique<T>(items: T[]): T[] {
	return [...new Set(items)];
}
