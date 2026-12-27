// Dishes and Restaurants pages: lists for everyone in the household, and
// rename and merge for owners. Each function takes the database and the
// caller explicitly, so tests can call them without a request. Server
// functions in names.ts resolve the caller from the session first.
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "#/db";
import * as schema from "#/db/schema";
import {
	type ListNamesInput,
	listNamesInput,
	type MergeInput,
	mergeInput,
	NAME_LIST_LIMIT,
	type NameKind,
	type RenameInput,
	renameInput,
} from "#/lib/name-input";
import { normalizeName, prefixUpperBound } from "#/lib/normalize";
import { requireOwner } from "#/server/households.server";

const { dishes, mealDishes, meals, restaurants } = schema;

/** The caller: who they are, their active household and their role there. */
export type NamesCtx = {
	householdId: string;
	userId: string;
	role: schema.HouseholdRole;
};

/** A request that can't be done as asked, with a message for the person. */
export class NameError extends Error {
	override name = "NameError";
}

export type NameRow = {
	id: string;
	name: string;
	/** Meals the dish was in, or meals eaten at the restaurant. */
	count: number;
	lastAt: number | null;
};

export type RenameResult =
	| { ok: true }
	| { ok: false; clash: { id: string; name: string } };

export type MergePreview = {
	from: { id: string; name: string; meals: number };
	into: { id: string; name: string; meals: number };
	/** Meals that have both. For restaurants this is always 0. */
	both: number;
};

const noun = (kind: NameKind) => (kind === "dish" ? "dish" : "restaurant");

// Dishes and restaurants have the same columns, so one set of helpers serves
// both. `link` is the meal_dishes column that points at the table.
function tableFor(kind: NameKind) {
	return kind === "dish"
		? { table: dishes, link: mealDishes.dishId }
		: { table: restaurants, link: mealDishes.restaurantId };
}

function parse<S extends z.ZodType>(
	schemaToUse: S,
	input: unknown,
): z.output<S> {
	const result = schemaToUse.safeParse(input);
	if (!result.success) {
		throw new NameError(result.error.issues[0]?.message ?? "Invalid request");
	}
	return result.data;
}

// ---------------------------------------------------------------------------
// Lists

/**
 * Every dish or restaurant in the household, with how many meals it was in
 * and when it was last eaten. A to Z by default, or most eaten first. An
 * optional prefix filters the same way autocomplete does.
 */
export async function listNamesIn(
	db: Db,
	ctx: NamesCtx,
	rawInput: ListNamesInput,
): Promise<NameRow[]> {
	const input = parse(listNamesInput, rawInput);
	const { table, link } = tableFor(input.kind);
	const count = sql<number>`count(distinct ${mealDishes.mealId})`;
	const lastAt = sql<number | null>`max(${meals.eatenAt})`;
	const q = normalizeName(input.prefix);
	const order =
		input.sort === "count"
			? [desc(count), sql`${lastAt} desc nulls last`, asc(table.normalizedName)]
			: [asc(table.normalizedName)];
	const rows = await db
		.select({ id: table.id, name: table.name, count, lastAt })
		.from(table)
		.leftJoin(mealDishes, eq(link, table.id))
		.leftJoin(meals, eq(meals.id, mealDishes.mealId))
		.where(
			and(
				eq(table.householdId, ctx.householdId),
				q
					? and(
							gte(table.normalizedName, q),
							lt(table.normalizedName, prefixUpperBound(q)),
						)
					: undefined,
			),
		)
		.groupBy(table.id)
		.orderBy(...order)
		.limit(NAME_LIST_LIMIT);
	return rows.map((r) => ({
		id: r.id,
		name: r.name,
		count: Number(r.count),
		lastAt: r.lastAt === null ? null : Number(r.lastAt),
	}));
}

// ---------------------------------------------------------------------------
// Rename

/**
 * Renames a dish or restaurant. A change of case or spacing only changes how
 * it shows. A name that matches another entry in the household writes
 * nothing and returns that entry, so the page can offer a merge instead.
 */
export async function renameIn(
	db: Db,
	ctx: NamesCtx,
	rawInput: RenameInput,
): Promise<RenameResult> {
	requireOwner(ctx);
	const input = parse(renameInput, rawInput);
	const { table } = tableFor(input.kind);
	const normalizedName = normalizeName(input.name);

	const [mine, clashes] = await db.batch([
		db
			.select({ id: table.id })
			.from(table)
			.where(
				and(eq(table.id, input.id), eq(table.householdId, ctx.householdId)),
			)
			.limit(1),
		db
			.select({ id: table.id, name: table.name })
			.from(table)
			.where(
				and(
					eq(table.householdId, ctx.householdId),
					eq(table.normalizedName, normalizedName),
				),
			)
			.limit(1),
	]);
	if (mine.length === 0) {
		throw new NameError(`That ${noun(input.kind)} isn't in your household`);
	}
	const clash = clashes[0];
	if (clash && clash.id !== input.id) return { ok: false, clash };

	try {
		await db
			.update(table)
			.set({ name: input.name, normalizedName })
			.where(
				and(eq(table.id, input.id), eq(table.householdId, ctx.householdId)),
			);
	} catch (err) {
		// Someone saved a meal with this very name a moment ago.
		if (!String(err).includes("UNIQUE")) throw err;
		const [late] = await db
			.select({ id: table.id, name: table.name })
			.from(table)
			.where(
				and(
					eq(table.householdId, ctx.householdId),
					eq(table.normalizedName, normalizedName),
				),
			)
			.limit(1);
		if (!late) throw err;
		return { ok: false, clash: late };
	}
	return { ok: true };
}

// ---------------------------------------------------------------------------
// Merge

/** Both entries, checked to be in the household, with their meal counts. */
export async function previewMergeIn(
	db: Db,
	ctx: NamesCtx,
	rawInput: MergeInput,
): Promise<MergePreview> {
	requireOwner(ctx);
	const input = parse(mergeInput, rawInput);
	const { table, link } = tableFor(input.kind);
	const ids = [input.fromId, input.intoId];

	const [entries, counts, shared] = await db.batch([
		db
			.select({ id: table.id, name: table.name })
			.from(table)
			.where(
				and(inArray(table.id, ids), eq(table.householdId, ctx.householdId)),
			),
		db
			.select({
				id: sql<string>`${link}`,
				meals: sql<number>`count(distinct ${mealDishes.mealId})`,
			})
			.from(mealDishes)
			.where(inArray(link, ids))
			.groupBy(link),
		db
			.select({ mealId: mealDishes.mealId })
			.from(mealDishes)
			.where(inArray(mealDishes.dishId, input.kind === "dish" ? ids : [""]))
			.groupBy(mealDishes.mealId)
			.having(sql`count(distinct ${mealDishes.dishId}) = 2`),
	]);

	const from = entries.find((e) => e.id === input.fromId);
	const into = entries.find((e) => e.id === input.intoId);
	if (!from || !into) {
		throw new NameError(
			`That ${noun(input.kind)} isn't in your household anymore. Refresh and try again.`,
		);
	}
	const mealsFor = (id: string) =>
		Number(counts.find((c) => c.id === id)?.meals ?? 0);
	return {
		from: { ...from, meals: mealsFor(from.id) },
		into: { ...into, meals: mealsFor(into.id) },
		both: shared.length,
	};
}

/**
 * Merges one dish or restaurant into another in one D1 batch: every meal that
 * used `fromId` now uses `intoId`, and `fromId` is deleted. For dishes, a meal
 * that had both keeps only its earlier row, with that row's Home/Out and
 * restaurant, since a meal lists each dish once. Rows are updated in place, so
 * each meal keeps its dish order. Returns how many meals moved.
 */
export async function mergeIn(
	db: Db,
	ctx: NamesCtx,
	rawInput: MergeInput,
): Promise<{ moved: number }> {
	const preview = await previewMergeIn(db, ctx, rawInput);
	const input = parse(mergeInput, rawInput);
	const { fromId, intoId } = input;

	try {
		if (input.kind === "dish") {
			await db.batch([
				db
					.delete(mealDishes)
					.where(
						and(
							inArray(mealDishes.dishId, [fromId, intoId]),
							sql`exists (select 1 from meal_dishes o where o.meal_id = ${mealDishes.mealId} and o.dish_id in (${fromId}, ${intoId}) and o.rowid < meal_dishes.rowid)`,
						),
					),
				db
					.update(mealDishes)
					.set({ dishId: intoId })
					.where(eq(mealDishes.dishId, fromId)),
				db
					.delete(dishes)
					.where(
						and(eq(dishes.id, fromId), eq(dishes.householdId, ctx.householdId)),
					),
			]);
		} else {
			await db.batch([
				db
					.update(mealDishes)
					.set({ restaurantId: intoId })
					.where(eq(mealDishes.restaurantId, fromId)),
				db
					.delete(restaurants)
					.where(
						and(
							eq(restaurants.id, fromId),
							eq(restaurants.householdId, ctx.householdId),
						),
					),
			]);
		}
	} catch (err) {
		// The kept entry was merged away or removed between the check and the
		// write. The batch rolled back, so nothing changed.
		if (String(err).includes("FOREIGN KEY")) {
			throw new NameError(
				`That ${noun(input.kind)} changed while you were merging. Refresh and try again.`,
			);
		}
		throw err;
	}
	return { moved: preview.from.meals };
}
