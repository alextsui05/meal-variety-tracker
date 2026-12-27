import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AppNav } from "#/components/AppNav";
import { Combobox } from "#/components/Combobox";
import { invalidateMealQueries } from "#/components/LogMealForm";
import { useDebouncedValue, useNameSearch } from "#/components/name-search";
import { MAX_NAME_LENGTH } from "#/lib/meal-constants";
import { dishesSearch, type NameKind, type NameSort } from "#/lib/name-input";
import {
	listNames,
	mergeNames,
	previewMerge,
	renameName,
} from "#/server/names";
import type { NameRow } from "#/server/names.server";

export const Route = createFileRoute("/_authed/dishes")({
	validateSearch: dishesSearch,
	component: DishesPage,
});

const message = (err: unknown) =>
	err instanceof Error ? err.message : "Something went wrong";

const shortDate = (ms: number) =>
	new Date(ms).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
	});

const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;

function countLine(kind: NameKind, row: NameRow): string {
	if (row.count === 0)
		return kind === "dish" ? "Not eaten yet" : "No visits yet";
	const times =
		kind === "dish"
			? plural(row.count, "time", "times")
			: plural(row.count, "visit", "visits");
	return row.lastAt ? `${times} · last ${shortDate(row.lastAt)}` : times;
}

const namesKey = (householdId: string | undefined) =>
	["names", householdId] as const;

function DishesPage() {
	const { session } = Route.useRouteContext();
	const search = Route.useSearch();
	const householdId = session.household?.id;
	const isOwner = session.household?.role === "owner";
	const kind: NameKind = search.tab === "restaurants" ? "restaurant" : "dish";

	const tabClass = "rounded px-3 py-1 text-sm";
	return (
		<main className="mx-auto max-w-md p-4 pb-16">
			<AppNav />
			<h1 className="text-2xl font-semibold">
				{kind === "dish" ? "Dishes" : "Restaurants"}
			</h1>
			<div role="tablist" className="mt-3 flex gap-1">
				<Link
					to="/dishes"
					search={{}}
					role="tab"
					aria-selected={kind === "dish"}
					className={`${tabClass} ${kind === "dish" ? "bg-gray-900 text-white" : "border"}`}
				>
					Dishes
				</Link>
				<Link
					to="/dishes"
					search={{ tab: "restaurants" }}
					role="tab"
					aria-selected={kind === "restaurant"}
					className={`${tabClass} ${kind === "restaurant" ? "bg-gray-900 text-white" : "border"}`}
				>
					Restaurants
				</Link>
			</div>
			{isOwner && (
				<p className="mt-3 text-sm text-gray-600">
					Rename to fix a spelling, or merge two entries that are the same{" "}
					{kind === "dish" ? "dish" : "place"}.
				</p>
			)}
			{householdId ? (
				<NameList
					key={kind}
					kind={kind}
					householdId={householdId}
					isOwner={isOwner}
				/>
			) : (
				<p className="mt-6">You aren't in a household yet.</p>
			)}
		</main>
	);
}

function NameList({
	kind,
	householdId,
	isOwner,
}: {
	kind: NameKind;
	householdId: string;
	isOwner: boolean;
}) {
	const [text, setText] = useState("");
	const [sort, setSort] = useState<NameSort>("name");
	const prefix = useDebouncedValue(text, 150);
	const list = useQuery({
		queryKey: [...namesKey(householdId), kind, prefix, sort],
		queryFn: () => listNames({ data: { kind, prefix, sort } }),
		retry: false,
	});
	const [openRow, setOpenRow] = useState<{
		id: string;
		mode: "rename" | "merge";
		intoId?: string;
	} | null>(null);
	const noun = kind === "dish" ? "dishes" : "restaurants";

	return (
		<section className="mt-4">
			<div className="flex items-end gap-2">
				<div className="flex-1">
					<label htmlFor="name-filter" className="sr-only">
						Search {noun}
					</label>
					<input
						id="name-filter"
						type="search"
						className="w-full rounded border px-3 py-2"
						placeholder={`Search ${noun}`}
						value={text}
						onChange={(e) => setText(e.target.value)}
					/>
				</div>
				<label className="text-sm">
					<span className="sr-only">Sort</span>
					<select
						className="rounded border px-2 py-2"
						value={sort}
						onChange={(e) => setSort(e.target.value as NameSort)}
					>
						<option value="name">A to Z</option>
						<option value="count">Most eaten</option>
					</select>
				</label>
			</div>
			{list.isPending ? (
				<p className="mt-6 text-gray-600">Loading…</p>
			) : list.isError ? (
				<p className="mt-6 text-red-700">{message(list.error)}</p>
			) : list.data.length === 0 ? (
				<p className="mt-6 text-gray-600">
					{text
						? `No ${noun} start with “${text.trim()}”.`
						: `No ${noun} yet. They show up here once you log a meal.`}
				</p>
			) : (
				<ul className="mt-3 divide-y">
					{list.data.map((row) => (
						<li key={row.id} className="py-2">
							<RowView
								kind={kind}
								row={row}
								isOwner={isOwner}
								open={openRow?.id === row.id ? openRow : null}
								onOpen={(mode, intoId) =>
									setOpenRow(mode ? { id: row.id, mode, intoId } : null)
								}
								householdId={householdId}
							/>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function RowView({
	kind,
	row,
	isOwner,
	open,
	onOpen,
	householdId,
}: {
	kind: NameKind;
	row: NameRow;
	isOwner: boolean;
	open: { mode: "rename" | "merge"; intoId?: string } | null;
	onOpen: (mode: "rename" | "merge" | null, intoId?: string) => void;
	householdId: string;
}) {
	return (
		<>
			<div className="flex items-start justify-between gap-2">
				<div className="min-w-0">
					{kind === "dish" ? (
						<Link
							to="/history"
							search={{ dish: row.id }}
							className="text-sm font-medium underline-offset-2 hover:underline"
						>
							{row.name}
						</Link>
					) : (
						<p className="text-sm font-medium">{row.name}</p>
					)}
					<p className="text-xs text-gray-600">{countLine(kind, row)}</p>
				</div>
				{isOwner && !open && (
					<div className="flex shrink-0 gap-3">
						<button
							type="button"
							className="text-sm text-gray-600 underline"
							onClick={() => onOpen("rename")}
						>
							Rename
						</button>
						<button
							type="button"
							className="text-sm text-gray-600 underline"
							onClick={() => onOpen("merge")}
						>
							Merge
						</button>
					</div>
				)}
			</div>
			{open?.mode === "rename" && (
				<RenameForm
					kind={kind}
					row={row}
					householdId={householdId}
					onDone={() => onOpen(null)}
					onMergeInstead={(intoId) => onOpen("merge", intoId)}
				/>
			)}
			{open?.mode === "merge" && (
				<MergePanel
					kind={kind}
					row={row}
					householdId={householdId}
					initialIntoId={open.intoId}
					onDone={() => onOpen(null)}
				/>
			)}
		</>
	);
}

/** Refreshes the lists here and every screen that shows dish names. */
function useRefreshNames(householdId: string) {
	const queryClient = useQueryClient();
	return async () => {
		invalidateMealQueries(queryClient, householdId);
		await queryClient.invalidateQueries({ queryKey: namesKey(householdId) });
	};
}

function RenameForm({
	kind,
	row,
	householdId,
	onDone,
	onMergeInstead,
}: {
	kind: NameKind;
	row: NameRow;
	householdId: string;
	onDone: () => void;
	onMergeInstead: (intoId: string) => void;
}) {
	const refresh = useRefreshNames(householdId);
	const [name, setName] = useState(row.name);
	const rename = useMutation({
		mutationFn: (next: string) =>
			renameName({ data: { kind, id: row.id, name: next } }),
		onSuccess: async (result) => {
			if (result.ok) {
				await refresh();
				onDone();
			}
		},
	});
	const clash = rename.data && !rename.data.ok ? rename.data.clash : null;
	const inputId = `rename-${row.id}`;

	return (
		<form
			className="mt-2 rounded border p-3"
			onSubmit={(e) => {
				e.preventDefault();
				rename.mutate(name);
			}}
		>
			<label className="block text-sm" htmlFor={inputId}>
				New name for {row.name}
			</label>
			<input
				id={inputId}
				className="mt-1 w-full rounded border px-3 py-2"
				value={name}
				maxLength={MAX_NAME_LENGTH}
				required
				onChange={(e) => {
					setName(e.target.value);
					rename.reset();
				}}
			/>
			<div className="mt-2 flex gap-2">
				<button
					type="submit"
					disabled={rename.isPending}
					className="rounded bg-black px-3 py-1.5 text-sm text-white disabled:opacity-50"
				>
					Save
				</button>
				<button
					type="button"
					className="rounded border px-3 py-1.5 text-sm"
					onClick={onDone}
				>
					Cancel
				</button>
			</div>
			{clash && (
				<div className="mt-2 text-sm">
					<p>{clash.name} already exists. Merge into it instead?</p>
					<button
						type="button"
						className="mt-1 rounded border px-3 py-1.5 text-sm"
						onClick={() => onMergeInstead(clash.id)}
					>
						Merge into {clash.name}
					</button>
				</div>
			)}
			{rename.isError && (
				<p className="mt-2 text-sm text-red-700">{message(rename.error)}</p>
			)}
		</form>
	);
}

function MergePanel({
	kind,
	row,
	householdId,
	initialIntoId,
	onDone,
}: {
	kind: NameKind;
	row: NameRow;
	householdId: string;
	initialIntoId?: string;
	onDone: () => void;
}) {
	const refresh = useRefreshNames(householdId);
	const [text, setText] = useState("");
	const [intoId, setIntoId] = useState(initialIntoId);
	const { options, loading } = useNameSearch(kind, householdId, text);
	const choices = options.filter((o) => o.id !== row.id);

	const preview = useQuery({
		queryKey: [...namesKey(householdId), "preview", kind, row.id, intoId],
		queryFn: () =>
			previewMerge({ data: { kind, fromId: row.id, intoId: intoId ?? "" } }),
		enabled: Boolean(intoId),
		retry: false,
	});
	const merge = useMutation({
		mutationFn: () =>
			mergeNames({ data: { kind, fromId: row.id, intoId: intoId ?? "" } }),
		onSuccess: async () => {
			await refresh();
			onDone();
		},
	});

	return (
		<div className="mt-2 rounded border p-3">
			{!intoId ? (
				<Combobox
					label={`Merge ${row.name} into…`}
					value={text}
					onValueChange={setText}
					options={choices}
					loading={loading}
					placeholder={`Search ${kind === "dish" ? "dishes" : "restaurants"}`}
					onPick={(p) => {
						if (p.id) setIntoId(p.id);
					}}
				/>
			) : preview.isPending ? (
				<p className="text-sm text-gray-600">Checking…</p>
			) : preview.isError ? (
				<p className="text-sm text-red-700">{message(preview.error)}</p>
			) : (
				<MergeConfirm kind={kind} p={preview.data} />
			)}
			<div className="mt-3 flex gap-2">
				{intoId && preview.isSuccess && (
					<button
						type="button"
						disabled={merge.isPending}
						className="rounded bg-black px-3 py-1.5 text-sm text-white disabled:opacity-50"
						onClick={() => merge.mutate()}
					>
						Merge
					</button>
				)}
				{intoId && (
					<button
						type="button"
						className="rounded border px-3 py-1.5 text-sm"
						onClick={() => {
							setIntoId(undefined);
							merge.reset();
						}}
					>
						Pick another
					</button>
				)}
				<button
					type="button"
					className="rounded border px-3 py-1.5 text-sm"
					onClick={onDone}
				>
					Cancel
				</button>
			</div>
			{merge.isError && (
				<p className="mt-2 text-sm text-red-700">{message(merge.error)}</p>
			)}
		</div>
	);
}

function MergeConfirm({
	kind,
	p,
}: {
	kind: NameKind;
	p: Awaited<ReturnType<typeof previewMerge>>;
}) {
	const meals = plural(p.from.meals, "meal", "meals");
	return (
		<div className="text-sm">
			<p className="font-medium">
				Merge {p.from.name} into {p.into.name}?
			</p>
			<p className="mt-1">
				{p.from.meals === 0
					? `${p.from.name} isn't in any meals, so it just goes away.`
					: `${p.from.name} is in ${meals}. ${
							p.from.meals === 1 ? "It" : "They"
						}’ll show ${p.into.name} instead, and ${p.from.name} goes away.`}
				{kind === "dish" && p.both > 0
					? ` ${plural(p.both, "meal has", "meals have")} both, so ${
							p.both === 1 ? "it keeps" : "each keeps"
						} one.`
					: ""}
			</p>
			<p className="mt-1 text-gray-600">This can’t be undone.</p>
		</div>
	);
}
