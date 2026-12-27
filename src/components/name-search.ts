import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ComboOption } from "#/components/Combobox";
import { normalizeName } from "#/lib/normalize";
import { searchDishes, searchRestaurants } from "#/server/meals";
import type { NameMatch } from "#/server/meals.server";

/** Returns `value` once it has stopped changing for `ms`. */
export function useDebouncedValue<T>(value: T, ms: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const t = setTimeout(() => setDebounced(value), ms);
		return () => clearTimeout(t);
	}, [value, ms]);
	return debounced;
}

export const nameSearchKey = (householdId: string) =>
	["name-search", householdId] as const;

/** Autocomplete matches for dishes or restaurants in the active household. */
export function useNameSearch(
	kind: "dish" | "restaurant",
	householdId: string,
	text: string,
	enabled = true,
) {
	const prefix = useDebouncedValue(normalizeName(text), 150);
	const query = useQuery({
		queryKey: [...nameSearchKey(householdId), kind, prefix],
		queryFn: () =>
			(kind === "dish" ? searchDishes : searchRestaurants)({
				data: { prefix },
			}),
		placeholderData: keepPreviousData,
		staleTime: 30_000,
		enabled,
	});
	const options: ComboOption[] = (query.data ?? []).map((m) =>
		toOption(kind, m),
	);
	return { options, loading: query.isFetching };
}

function toOption(kind: "dish" | "restaurant", m: NameMatch): ComboOption {
	if (m.count === 0) return { id: m.id, name: m.name };
	const noun =
		kind === "dish"
			? m.count === 1
				? "time"
				: "times"
			: m.count === 1
				? "visit"
				: "visits";
	return { id: m.id, name: m.name, detail: `${m.count} ${noun}` };
}
