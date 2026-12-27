// The context line under each Suggest pick.

function formatDay(ms: number, now: Date): string {
	const d = new Date(ms);
	const sameYear = d.getFullYear() === now.getFullYear();
	return d.toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		...(sameYear ? {} : { year: "numeric" }),
	});
}

/** "Last had Dec 3, home-cooked" or "Last had at Ippudo, Dec 3". */
export function lastHadLine(
	s: {
		lastAt: number;
		lastSource: "home" | "out";
		lastRestaurant: string | null;
	},
	now = new Date(),
): string {
	const day = formatDay(s.lastAt, now);
	if (s.lastSource === "out") {
		return s.lastRestaurant
			? `Last had at ${s.lastRestaurant}, ${day}`
			: `Last had ${day}, eaten out`;
	}
	return `Last had ${day}, home-cooked`;
}
