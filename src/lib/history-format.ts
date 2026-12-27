// Formatting for the History page: day headings and the Who ate line. Uses
// the device's local time, like the rest of the UI.

function startOfDay(d: Date): number {
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Yesterday", "Sat, Dec 20", or with the year when it differs. */
export function dayLabel(ts: number, now = new Date()): string {
	const day = new Date(ts);
	const diffDays = Math.round((startOfDay(now) - startOfDay(day)) / 86_400_000);
	if (diffDays === 0) return "Today";
	if (diffDays === 1) return "Yesterday";
	return day.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
	});
}

/** Meals grouped under one heading per local day, keeping their order. */
export function groupByDay<T extends { eatenAt: number }>(
	meals: T[],
	now = new Date(),
): { key: number; label: string; meals: T[] }[] {
	const groups: { key: number; label: string; meals: T[] }[] = [];
	for (const meal of meals) {
		const key = startOfDay(new Date(meal.eatenAt));
		const last = groups.at(-1);
		if (last && last.key === key) last.meals.push(meal);
		else
			groups.push({ key, label: dayLabel(meal.eatenAt, now), meals: [meal] });
	}
	return groups;
}

function joinNames(names: string[]): string {
	if (names.length <= 1) return names.join("");
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * "Alex and Sam ate" when the eaters aren't exactly the current members,
 * otherwise null, since "everyone" needs no line.
 */
export function eatersLine(
	eaters: { id: string; name: string }[],
	memberIds: string[],
): string | null {
	const ids = new Set(eaters.map((e) => e.id));
	const everyone =
		ids.size === memberIds.length && memberIds.every((id) => ids.has(id));
	if (everyone || eaters.length === 0) return null;
	return `${joinNames(eaters.map((e) => e.name || "Someone"))} ate`;
}
