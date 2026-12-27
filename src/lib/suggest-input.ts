// Input schemas for the Suggest page's server functions.
import { z } from "zod";
import { MEAL_TYPES } from "./meal-constants";
import { SUGGEST_SCOPES } from "./suggest";

export const suggestInput = z.object({
	mealType: z.enum(MEAL_TYPES),
	scope: z.enum(SUGGEST_SCOPES).default("household"),
	seed: z.number().int().min(0).max(0xffffffff).default(0),
});
export type SuggestInput = z.input<typeof suggestInput>;

export const dishIdInput = z.object({ dishId: z.string().min(1).max(64) });

/** Search params on the Log meal page, set by Log this. */
export const logMealSearch = z.object({
	dish: z.string().min(1).max(64).optional().catch(undefined),
	type: z.enum(MEAL_TYPES).optional().catch(undefined),
});
