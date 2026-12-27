import { useQueryClient } from "@tanstack/react-query";
import {
	Link,
	useNavigate,
	useRouteContext,
	useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { setFlash } from "#/lib/flash";
import { setActiveHousehold } from "#/server/households";

/**
 * Switches the session to another household, drops everything cached for the
 * old one and opens Log meal.
 */
export function useSwitchHousehold() {
	const queryClient = useQueryClient();
	const router = useRouter();
	const navigate = useNavigate();
	return async (householdId: string, note?: string) => {
		await setActiveHousehold({ data: { householdId } });
		queryClient.clear();
		await router.invalidate();
		if (note) setFlash(note);
		await navigate({ to: "/", search: {} });
	};
}

/** The active household, with a menu for people in more than one. */
function HouseholdSwitcher() {
	const { session } = useRouteContext({ from: "/_authed" });
	const switchHousehold = useSwitchHousehold();
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const active = session.household;
	if (!active) return null;

	if (session.households.length < 2) {
		return (
			<Link to="/household" className="text-sm font-medium text-gray-800">
				{active.name}
			</Link>
		);
	}
	return (
		<div className="flex items-center gap-2">
			<label className="sr-only" htmlFor="household-switcher">
				Household
			</label>
			<select
				id="household-switcher"
				className="max-w-[16rem] rounded border px-2 py-1 text-sm font-medium"
				value={active.id}
				disabled={busy}
				onChange={async (e) => {
					setError(null);
					setBusy(true);
					try {
						await switchHousehold(e.target.value);
					} catch (err) {
						setError(
							err instanceof Error ? err.message : "Couldn't switch households",
						);
					} finally {
						setBusy(false);
					}
				}}
			>
				{session.households.map((h) => (
					<option key={h.id} value={h.id}>
						{h.name}
						{h.role === "owner" ? " (owner)" : ""}
					</option>
				))}
			</select>
			{error && <span className="text-sm text-red-700">{error}</span>}
		</div>
	);
}

/** The household switcher and links between the signed-in pages. */
export function AppNav() {
	const linkClass = "rounded px-2 py-1 text-sm text-gray-600";
	const activeClass = "bg-gray-900 text-white";
	return (
		<div className="mb-3">
			<div className="mb-2">
				<HouseholdSwitcher />
			</div>
			<nav aria-label="Pages" className="flex flex-wrap gap-1">
				<Link
					to="/"
					search={{}}
					className={linkClass}
					activeOptions={{ exact: true, includeSearch: false }}
					activeProps={{ className: activeClass }}
				>
					Log meal
				</Link>
				<Link
					to="/suggest"
					className={linkClass}
					activeProps={{ className: activeClass }}
				>
					Suggest
				</Link>
				<Link
					to="/history"
					className={linkClass}
					activeProps={{ className: activeClass }}
				>
					History
				</Link>
				<Link
					to="/dishes"
					search={{}}
					className={linkClass}
					activeOptions={{ includeSearch: false }}
					activeProps={{ className: activeClass }}
				>
					Dishes
				</Link>
				<Link
					to="/household"
					className={linkClass}
					activeProps={{ className: activeClass }}
				>
					Household
				</Link>
			</nav>
		</div>
	);
}
