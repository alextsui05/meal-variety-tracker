// Input schemas for the meal server functions. The client runs the same
// schemas before sending, so people see the same messages either way.
import { z } from "zod";
import {
	DISH_SOURCES,
	MAX_DISHES_PER_MEAL,
	MAX_NAME_LENGTH,
	MEAL_TYPES,
} from "./meal-constants";

const id = z.string().min(1).max(64);
const name = z
	.string()
	.trim()
	.min(1, "Names can't be empty")
	.max(MAX_NAME_LENGTH, `Names can be up to ${MAX_NAME_LENGTH} characters`);

const EARLIEST = Date.UTC(2000, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

export const dishInput = z
	.object({
		dishId: id.optional(),
		name: name.optional(),
		source: z.enum(DISH_SOURCES),
		restaurantId: id.optional(),
		restaurantName: name.optional(),
	})
	.refine((d) => d.dishId || d.name, { message: "Each dish needs a name" })
	.refine((d) => d.source === "out" || (!d.restaurantId && !d.restaurantName), {
		message: "Only eat-out dishes can have a restaurant",
	});

export const logMealInput = z.object({
	type: z.enum(MEAL_TYPES),
	eatenAt: z
		.number()
		.int()
		.min(EARLIEST, "That date is too far back")
		// Checked at call time, not schema creation time.
		.refine((t) => t <= Date.now() + DAY_MS, {
			message: "That time is more than a day ahead",
		}),
	dishes: z
		.array(dishInput)
		.min(1, "Add at least one dish")
		.max(
			MAX_DISHES_PER_MEAL,
			`A meal can have up to ${MAX_DISHES_PER_MEAL} dishes`,
		),
	eaterIds: z.array(id).min(1, "Tick at least one person who ate").max(100),
});
export type LogMealInput = z.input<typeof logMealInput>;
export type DishInput = z.input<typeof dishInput>;

export const searchInput = z.object({
	prefix: z.string().max(MAX_NAME_LENGTH).default(""),
});

export const mealIdInput = z.object({ mealId: id });

/** Editing a meal sends the same fields as logging one, plus its id. */
export const updateMealInput = logMealInput.extend({ mealId: id });
export type UpdateMealInput = z.input<typeof updateMealInput>;

/** Meals on one History page come back this many at a time. */
export const HISTORY_PAGE_SIZE = 20;

export const listMealsInput = z.object({
	type: z.enum(MEAL_TYPES).optional(),
	dishId: id.optional(),
	/** Only meals with a home-cooked dish, or with an eaten-out one. */
	source: z.enum(DISH_SOURCES).optional(),
	/** Only meals with a dish from this restaurant. */
	restaurantId: id.optional(),
	/** Only meals the signed-in person ate. */
	mine: z.boolean().default(false),
	/**
	 * Only meals eaten before this time (ms). The History page sends the start
	 * of the day after the date someone jumps to, in their own time zone.
	 */
	before: z.number().int().min(EARLIEST).max(8.64e15).optional(),
	/** nextCursor from the previous page. */
	cursor: z.string().min(1).max(100).optional(),
});
export type ListMealsInput = z.input<typeof listMealsInput>;

/** Search params on the History and Edit meal pages: the History filters. */
export const historySearch = z.object({
	type: z.enum(MEAL_TYPES).optional().catch(undefined),
	dish: id.optional().catch(undefined),
	source: z.enum(DISH_SOURCES).optional().catch(undefined),
	restaurant: id.optional().catch(undefined),
	mine: z.boolean().optional().catch(undefined),
	/** A local day, "YYYY-MM-DD", to start the list at. */
	date: z
		.string()
		.refine((d) => parseLocalDate(d) !== null)
		.optional()
		.catch(undefined),
});
export type HistorySearch = z.infer<typeof historySearch>;

/**
 * Midnight at the start of a "YYYY-MM-DD" day in the device's time zone, or
 * null when the text isn't a real date.
 */
export function parseLocalDate(text: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (!m) return null;
	const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
	const date = new Date(y, mo, d);
	if (
		date.getFullYear() !== y ||
		date.getMonth() !== mo ||
		date.getDate() !== d
	)
		return null;
	if (date.getTime() < EARLIEST) return null;
	return date;
}

/** The "YYYY-MM-DD" day a time falls on, in the device's time zone. */
export function toLocalDate(ts: number): string {
	const d = new Date(ts);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Start of the day after a "YYYY-MM-DD" day: the History list's upper bound. */
export function endOfLocalDate(text: string): number | undefined {
	const day = parseLocalDate(text);
	if (!day) return undefined;
	return new Date(
		day.getFullYear(),
		day.getMonth(),
		day.getDate() + 1,
	).getTime();
}

/** First readable message from a failed parse, for showing in the form. */
export function firstIssue(error: z.ZodError): string {
	return error.issues[0]?.message ?? "Something in the meal isn't valid";
}
