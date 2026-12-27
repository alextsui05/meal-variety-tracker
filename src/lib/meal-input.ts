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

/** First readable message from a failed parse, for showing in the form. */
export function firstIssue(error: z.ZodError): string {
	return error.issues[0]?.message ?? "Something in the meal isn't valid";
}
