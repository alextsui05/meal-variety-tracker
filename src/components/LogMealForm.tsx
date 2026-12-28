// The Log meal form: meal type, time, dish chips with Home / Out and a
// restaurant, who ate, and Save. With a mealId it edits that meal instead.
import {
	type QueryClient,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";
import { Combobox } from "#/components/Combobox";
import { nameSearchKey, useNameSearch } from "#/components/name-search";
import {
	MAX_DISHES_PER_MEAL,
	MEAL_TYPE_LABELS,
	MEAL_TYPES,
	type MealType,
} from "#/lib/meal-constants";
import {
	type DishChip,
	draftToInput,
	type MealDraft,
	newChipKey,
	type Picked,
} from "#/lib/meal-draft";
import { firstIssue, type LogMealInput, logMealInput } from "#/lib/meal-input";
import { defaultMealType } from "#/lib/meal-type";
import { normalizeName } from "#/lib/normalize";
import { logMeal, updateMeal } from "#/server/meals";
import type { Member } from "#/server/meals.server";
import type { DishPrefill } from "#/server/suggest.server";

/** "YYYY-MM-DDTHH:mm" in local time, for a datetime-local input. */
function toLocalInput(d: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
		d.getHours(),
	)}:${pad(d.getMinutes())}`;
}

/**
 * Refreshes everything a saved, edited or deleted meal can change: Recent
 * meals, History, the edit form, autocomplete counts, Suggest and Log this.
 */
export function invalidateMealQueries(
	queryClient: QueryClient,
	householdId: string,
) {
	for (const key of [
		["log-meal-context"],
		["history"],
		["meal"],
		["suggestions"],
		["dish-prefill"],
		nameSearchKey(householdId),
	]) {
		queryClient.invalidateQueries({ queryKey: key });
	}
}

/** What Log this on the Suggest page starts the form with. */
export type LogMealPrefill = { type?: MealType; dish?: DishPrefill };

function prefillChips(prefill?: LogMealPrefill): DishChip[] {
	const dish = prefill?.dish;
	if (!dish) return [];
	return [
		{
			key: newChipKey(),
			dishId: dish.dishId,
			name: dish.name,
			source: dish.source,
			restaurant: dish.restaurant ?? { name: "" },
		},
	];
}

export function LogMealForm({
	householdId,
	members,
	prefill,
	mealId,
	initial,
	onLogged,
}: {
	householdId: string;
	members: Member[];
	prefill?: LogMealPrefill;
	/** Edit this meal instead of logging a new one; pass `initial` with it. */
	mealId?: string;
	/** Starting state: the meal being edited, or a copy for Log again. */
	initial?: MealDraft;
	onLogged: (type: MealType) => void;
}) {
	const queryClient = useQueryClient();
	const editing = Boolean(mealId);
	const [when, setWhen] = useState(() =>
		toLocalInput(initial ? new Date(initial.eatenAt) : new Date()),
	);
	// A saved meal's type was already chosen, so a new time doesn't re-pick it.
	const [typeTouched, setTypeTouched] = useState(() =>
		Boolean(initial || prefill?.type),
	);
	const [pickedType, setPickedType] = useState<MealType>(
		() => initial?.type ?? prefill?.type ?? defaultMealType(new Date()),
	);
	const [dishText, setDishText] = useState("");
	const [chips, setChips] = useState<DishChip[]>(
		() => initial?.chips ?? prefillChips(prefill),
	);
	const [ateOut, setAteOut] = useState(initial?.ateOut ?? false);
	const [sharedRestaurant, setSharedRestaurant] = useState<Picked>(
		() => initial?.sharedRestaurant ?? { name: "" },
	);
	const [eaters, setEaters] = useState<Set<string>>(
		() => new Set(initial?.eaterIds ?? members.map((m) => m.id)),
	);
	const [error, setError] = useState<string | null>(null);

	const whenDate = new Date(when);
	const type =
		typeTouched || Number.isNaN(whenDate.getTime())
			? pickedType
			: defaultMealType(whenDate);

	const dishSearch = useNameSearch("dish", householdId, dishText);
	const inMeal = new Set(chips.map((c) => normalizeName(c.name)));
	const dishOptions = dishSearch.options.filter(
		(o) => !inMeal.has(normalizeName(o.name)),
	);

	const save = useMutation({
		mutationFn: async (data: LogMealInput) => {
			if (mealId) await updateMeal({ data: { ...data, mealId } });
			else await logMeal({ data });
		},
		onSuccess: () => {
			invalidateMealQueries(queryClient, householdId);
			onLogged(type);
			if (!editing) reset();
		},
		onError: (e) => setError(e instanceof Error ? e.message : String(e)),
	});

	function reset() {
		setWhen(toLocalInput(new Date()));
		setTypeTouched(false);
		setDishText("");
		setChips([]);
		setAteOut(false);
		setSharedRestaurant({ name: "" });
		setEaters(new Set(members.map((m) => m.id)));
		setError(null);
	}

	function addDish(p: Picked) {
		const name = p.name.trim();
		if (!name) return;
		setDishText("");
		if (inMeal.has(normalizeName(name))) return;
		if (chips.length >= MAX_DISHES_PER_MEAL) {
			setError(`A meal can have up to ${MAX_DISHES_PER_MEAL} dishes`);
			return;
		}
		setChips((cs) => [
			...cs,
			{
				key: newChipKey(),
				dishId: p.id,
				name,
				source: "home",
				restaurant: { name: "" },
			},
		]);
	}

	function updateChip(key: string, patch: Partial<DishChip>) {
		setChips((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
	}

	function submit() {
		setError(null);
		const data = draftToInput({
			type,
			eatenAt: whenDate.getTime(),
			chips,
			ateOut,
			sharedRestaurant,
			eaterIds: [...eaters],
		});
		const parsed = logMealInput.safeParse(data);
		if (!parsed.success) {
			setError(firstIssue(parsed.error));
			return;
		}
		save.mutate(data);
	}

	return (
		<form
			className="space-y-5"
			onSubmit={(e) => {
				e.preventDefault();
				submit();
			}}
		>
			<fieldset>
				<legend className="text-sm font-medium">Meal</legend>
				<div className="mt-1 grid grid-cols-4 gap-1">
					{MEAL_TYPES.map((t) => (
						<button
							key={t}
							type="button"
							aria-pressed={type === t}
							className={`rounded border px-2 py-2 text-sm ${
								type === t ? "border-gray-900 bg-gray-900 text-white" : ""
							}`}
							onClick={() => {
								setTypeTouched(true);
								setPickedType(t);
							}}
						>
							{MEAL_TYPE_LABELS[t]}
						</button>
					))}
				</div>
			</fieldset>

			<div>
				<label htmlFor="meal-when" className="block text-sm font-medium">
					When
				</label>
				<input
					id="meal-when"
					type="datetime-local"
					className="mt-1 w-full rounded border px-3 py-2"
					value={when}
					onChange={(e) => setWhen(e.target.value)}
					required
				/>
			</div>

			<div>
				<Combobox
					label="Dishes"
					placeholder="Type a dish"
					value={dishText}
					onValueChange={setDishText}
					options={dishOptions}
					onPick={addDish}
					allowCreate
					loading={dishSearch.loading}
				/>
				{chips.length > 0 && (
					<ul className="mt-3 space-y-2">
						{chips.map((c) => (
							<DishChipRow
								key={c.key}
								chip={c}
								householdId={householdId}
								ateOut={ateOut}
								onChange={(patch) => updateChip(c.key, patch)}
								onRemove={() =>
									setChips((cs) => cs.filter((x) => x.key !== c.key))
								}
							/>
						))}
					</ul>
				)}
			</div>

			<div className="space-y-2">
				<label className="flex items-center gap-2 text-sm">
					<input
						type="checkbox"
						checked={ateOut}
						onChange={(e) => setAteOut(e.target.checked)}
					/>
					We ate out
				</label>
				{ateOut && (
					<RestaurantField
						householdId={householdId}
						value={sharedRestaurant}
						onChange={setSharedRestaurant}
						label="Restaurant"
					/>
				)}
			</div>

			{members.length > 1 && (
				<fieldset>
					<legend className="text-sm font-medium">Who ate</legend>
					<div className="mt-1 flex flex-wrap gap-3">
						{members.map((m) => (
							<label key={m.id} className="flex items-center gap-2 text-sm">
								<input
									type="checkbox"
									checked={eaters.has(m.id)}
									onChange={(e) =>
										setEaters((prev) => {
											const next = new Set(prev);
											if (e.target.checked) next.add(m.id);
											else next.delete(m.id);
											return next;
										})
									}
								/>
								{m.name || m.email}
							</label>
						))}
					</div>
				</fieldset>
			)}

			{error && (
				<p role="alert" className="text-sm text-red-700">
					{error}
				</p>
			)}

			<button
				type="submit"
				disabled={chips.length === 0 || save.isPending}
				className="w-full rounded bg-gray-900 px-3 py-2 text-white disabled:opacity-40"
			>
				{save.isPending
					? "Saving…"
					: editing
						? "Save changes"
						: `Save ${MEAL_TYPE_LABELS[type].toLowerCase()}`}
			</button>
		</form>
	);
}

function DishChipRow({
	chip,
	householdId,
	ateOut,
	onChange,
	onRemove,
}: {
	chip: DishChip;
	householdId: string;
	ateOut: boolean;
	onChange: (patch: Partial<DishChip>) => void;
	onRemove: () => void;
}) {
	const out = ateOut || chip.source === "out";
	return (
		<li className="rounded border p-2">
			<div className="flex items-center justify-between gap-2">
				<span className="font-medium">{chip.name}</span>
				<div className="flex items-center gap-1">
					{!ateOut && (
						<div className="flex overflow-hidden rounded border text-xs">
							{(["home", "out"] as const).map((s) => (
								<button
									key={s}
									type="button"
									aria-pressed={chip.source === s}
									className={`px-2 py-1 ${
										chip.source === s ? "bg-gray-900 text-white" : ""
									}`}
									onClick={() => onChange({ source: s })}
								>
									{s === "home" ? "Home" : "Out"}
								</button>
							))}
						</div>
					)}
					<button
						type="button"
						aria-label={`Remove ${chip.name}`}
						className="px-2 py-1 text-gray-500"
						onClick={onRemove}
					>
						×
					</button>
				</div>
			</div>
			{out && !ateOut && (
				<div className="mt-2">
					<RestaurantField
						householdId={householdId}
						value={chip.restaurant}
						onChange={(restaurant) => onChange({ restaurant })}
						label={`Restaurant for ${chip.name}`}
						hideLabel
					/>
				</div>
			)}
		</li>
	);
}

function RestaurantField({
	householdId,
	value,
	onChange,
	label,
	hideLabel,
}: {
	householdId: string;
	value: Picked;
	onChange: (p: Picked) => void;
	label: string;
	hideLabel?: boolean;
}) {
	const search = useNameSearch("restaurant", householdId, value.name);
	return (
		<Combobox
			label={label}
			hideLabel={hideLabel}
			placeholder="Restaurant (optional)"
			value={value.name}
			// Typing drops a picked id: the text is the restaurant now.
			onValueChange={(name) => onChange({ name })}
			options={search.options}
			onPick={onChange}
			loading={search.loading}
		/>
	);
}
