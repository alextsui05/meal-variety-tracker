import { Link } from "@tanstack/react-router";

/** Links between the signed-in pages. */
export function AppNav() {
	const linkClass = "rounded px-2 py-1 text-sm text-gray-600";
	const activeClass = "bg-gray-900 text-white";
	return (
		<nav aria-label="Pages" className="mb-3 flex gap-1">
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
		</nav>
	);
}
