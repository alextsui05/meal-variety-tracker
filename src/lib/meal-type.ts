import type { MealType } from "./meal-constants";

/**
 * The meal type to pre-select for a time, in the device's local time:
 * breakfast before 10:30, lunch until 3:00 PM, dinner from 5:00 PM, and
 * snack in between.
 */
export function defaultMealType(at: Date): MealType {
	const minutes = at.getHours() * 60 + at.getMinutes();
	if (minutes < 10 * 60 + 30) return "breakfast";
	if (minutes < 15 * 60) return "lunch";
	if (minutes >= 17 * 60) return "dinner";
	return "snack";
}
