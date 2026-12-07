import { createApp } from "vue";
import "color-elements/color-picker";
import "color-elements/color-scale";

// Preset base colors offered as clickable swatches above the picker.
const swatches = {
	red: "oklch(54% 0.24 25)",
	orange: "oklch(74% 0.19 58)",
	yellow: "oklch(88% 0.2 95)",
	green: "oklch(70% 0.24 135)",
	cyan: "oklch(69% 0.15 205)",
	blue: "oklch(56% 0.24 260)",
	indigo: "oklch(50% 0.27 275)",
	purple: "oklch(57% 0.27 292)",
	magenta: "oklch(60% 0.25 10)",
	gray: "oklch(54% 0.04 250)",
};

// Default target lightness (OKLCh L, 0–1) of each stop, darkest to lightest.
// The number of stops, each stop's L, and whether the scale runs dark → light or
// light → dark can be customized in the UI or via ?l=…
const DEFAULT_STOPS = [0.2, 0.3, 0.38, 0.47, 0.56, 0.66, 0.76, 0.88, 0.97];
const MIN_STOPS = 2;
const MAX_STOPS = 20;

// What the callout uses tints for, and the L each use would ideally have in light and dark mode.
// Unless a specific stop is picked for a role, it uses the stop whose L is closest to this.
const USAGE_L = {
	background: { light: 0.97, dark: 0.2 },
	border: { light: 0.88, dark: 0.3 },
	text: { light: 0.2, dark: 0.97 },
	heading: { light: 0.47, dark: 0.66 },
};

/** URL param that holds the stop picked for a role, e.g. ?heading=70 or ?heading-dark=30 */
function usageParam (role, scheme) {
	return scheme === "dark" ? role + "-dark" : role;
}

/**
 * The name of each stop, evenly spread over 0–100 (e.g. 10, 20, …, 90 for 9 stops).
 * @param {number} count Number of stops
 * @returns {number[]}
 */
function getLevels (count) {
	return Array.from({ length: count }, (_, i) => Math.round(100 * (i + 1) / (count + 1)));
}

/**
 * Index of the stop whose L is closest to a given L
 * @param {number[]} stops
 * @param {number} l
 */
function closestStop (stops, l) {
	let distances = stops.map(stop => Math.abs(stop - l));
	return distances.indexOf(Math.min(...distances));
}

function clamp (min, n, max) {
	return Math.min(Math.max(n, min), max);
}

/**
 * Resample a list of L values to `count` stops, preserving the shape of the curve
 * (linear interpolation between the existing stops).
 * @param {number[]} stops
 * @param {number} count
 * @returns {number[]}
 */
function resample (stops, count) {
	if (stops.length === 1) {
		return Array(count).fill(stops[0]);
	}

	return Array.from({ length: count }, (_, i) => {
		let pos = i / (count - 1) * (stops.length - 1);
		let lo = Math.floor(pos);
		let hi = Math.min(lo + 1, stops.length - 1);
		let l = stops[lo] + (stops[hi] - stops[lo]) * (pos - lo);
		return Math.round(l * 1000) / 1000;
	});
}

/**
 * Work out the L of every stop from the ones that were set by hand.
 * Stops that were not are placed between the closest hand-set stops on either side,
 * keeping the same relative spacing they have in `baseline`.
 * The first and last stop use their baseline L unless set by hand
 * (or unless a hand-set stop has gone past it, in which case they move along with it).
 * @param {number[]} baseline The L of each stop if none were set by hand. Must be monotonic.
 * @param {number[]} stops The current L of each stop. Only used for those set by hand.
 * @param {boolean[]} touched Whether each stop has been set by hand
 * @returns {number[]} The new stops
 */
function interpolateStops (baseline, stops, touched) {
	let last = stops.length - 1;
	let ret = stops.map((l, i) => touched[i] ? l : null);

	// Hand-set stops closest to each end
	let first = stops[touched.indexOf(true)] ?? baseline[0];
	let final = stops[touched.lastIndexOf(true)] ?? baseline[last];
	let ascending = baseline[0] <= baseline[last];
	let [toStart, toEnd] = ascending ? [Math.min, Math.max] : [Math.max, Math.min];
	ret[0] ??= toStart(baseline[0], first);
	ret[last] ??= toEnd(baseline[last], final);

	// Fill the gaps between stops whose L we know
	let a = 0;

	for (let b = 1; b <= last; b++) {
		if (ret[b] === null) {
			continue;
		}

		let range = baseline[b] - baseline[a];

		for (let i = a + 1; i < b; i++) {
			let progress = range === 0 ? 0 : (baseline[i] - baseline[a]) / range;
			ret[i] = ret[a] + progress * (ret[b] - ret[a]);
		}

		a = b;
	}

	return ret.map(l => Math.round(l * 1000) / 1000);
}

/**
 * Parse the ?l= URL param: comma-separated L values (0–1), in stop order.
 * Whether they go up or down defines the direction of the scale.
 * Out of order values are sorted, since scales are always monotonic.
 * @param {string | null} value
 * @returns {number[] | null} `null` if absent or invalid
 */
function parseStops (value) {
	let stops = value?.split(",").map(l => Number(l.trim() || NaN));
	let valid = stops?.length >= MIN_STOPS && stops.length <= MAX_STOPS && stops.every(l => l >= 0 && l <= 1);

	if (!valid) {
		return null;
	}

	let descending = stops[0] > stops.at(-1);
	return stops.sort((a, b) => descending ? b - a : a - b);
}

/**
 * CSS variables for a scale: one `--color-{level}` per stop, plus one per role
 * (`--color-{role}` and `--color-{role}-dark`) for the stops the callout uses.
 * @param {Record<string, import("colorjs.io").default>} tints Keyed by level
 * @param {Record<string, {light: number, dark: number}>} usage Index of the stop each role uses, per color scheme
 */
function getCssVars (tints, usage) {
	let cssVars = {};
	let colors = Object.values(tints).map(display);

	for (let [i, level] of Object.keys(tints).entries()) {
		cssVars["--color-" + level] = colors[i];
	}

	for (let role in usage) {
		cssVars[`--color-${role}`] = colors[usage[role].light];
		cssVars[`--color-${role}-dark`] = colors[usage[role].dark];
	}

	return cssVars;
}

// Computing tints and serializing them is what makes dragging sliders slow, so both are cached.
// Tints are cached per scale and L, so that moving one stop only recalculates that stop.
const tintCache = {};
const displayCache = new WeakMap();

/** Cached version of `color.display()` */
function display (color) {
	let ret = displayCache.get(color);

	if (ret === undefined) {
		ret = color.display() + "";
		displayCache.set(color, ret);
	}

	return ret;
}

/** Whether the panels in the sidebar are open is remembered across visits */
const OPEN_KEY = "tints-open";

function readOpen () {
	try {
		return JSON.parse(localStorage.getItem(OPEN_KEY)) ?? {};
	}
	catch {
		return {};
	}
}

function progress(n, min, max) {
	return (n - min) / (max - min);
}

/** Returns a version of `fn` that delays running until `delay` ms have passed without another call. */
function debounce(fn, delay) {
	let timer;
	return function (...args) {
		clearTimeout(timer);
		timer = setTimeout(() => fn.apply(this, args), delay);
	};
}

/** The color space scales are computed in, unless a scale def sets its own `space`. */
const DEFAULT_SPACE = "oklch";

/**
 * The tunable numeric params a scale exposes, as `{ name: {min, max, default, step?} }`.
 * Everything on a scale def besides `name`, `space` and `getColor` is treated as a param.
 * @param {object} scale
 */
function getParams (scale) {
	let { name, space, getColor, ...params } = scale;
	return params;
}

/**
 * Scale definitions. `getColor(targetL, color)` receives the L the tint should have and a clone
 * of the base color converted to the scale's `space` (default: oklch), so coordinate-based
 * operations like set("l") operate in that space regardless of the space the picker produced
 * the color in.
 */
const scaleDefs = {
	raw: {
		name: "Raw",
		getColor: (targetL, color) => color.set("l", targetL),
	},
	clipped: {
		name: "Clipped (P3)",
		getColor: (targetL, color) => scaleDefs.raw.getColor(targetL, color).toGamut({ space: "p3", method: "clip" }),
	},
	mapped: {
		name: "Gamut mapped (sRGB)",
		getColor: (targetL, color) => {
			let l = color.get("l");
			color.set("l", targetL);
			if (targetL <= l + 0.01 && targetL >= l - 0.01) {
				return color;
			}

			return color.toGamut({ space: "srgb", method: "oklch.c" });
		},
	},
	mapped_p3: {
		name: "Gamut mapped (P3)",
		getColor: (targetL, color) => {
			let l = color.get("l");
			color.set("l", targetL);
			if (targetL <= l + 0.01 && targetL >= l - 0.01) {
				return color;
			}

			return color.toGamut({ space: "p3", method: "oklch.c" });
		},
	},
	oklchp3: {
		name: "Using (oklch-P3)",
		// Chroma in oklch-p3 is relative to the P3 gamut, so keeping it while changing L
		// keeps every tint in gamut.
		space: "oklch-p3",
		getColor: (targetL, color) => color.set("l", targetL),
	},
	pow: {
		name: "Power curve",
		getColor (targetL, color) {
			let l = color.get("l");
			color.set("l", targetL);
			let x = Math.max(progress(targetL, l, 0), progress(targetL, l, 1));
			let exp = l < targetL ? this.exp_lighter : this.exp_darker;
			color.set("c", c => c * (1 - x ** exp));
			return color;
		},
		exp_lighter: {min: 0.5, max: 3, default: 1},
		exp_darker: {min: 0.5, max: 3, default: 2},
	},
	colormix: {
		name: "color-mix()",
		getColor: (targetL, color) => {
			let l = color.get("l");
			let mixWith = targetL > l ? "white" : "black";
			let extremeL = targetL > l ? 1 : 0;
			let mixAmount = (targetL - l) / (extremeL - l);

			return color.mix(mixWith, mixAmount);
		},
	},
	hsl: {
		name: "HSL",
		// Keep the HSL hue and saturation and only change the HSL lightness.
		// HSL lightness is not perceptual, so we look for the one that gives the L we want.
		space: "hsl",
		getColor: (targetL, color) => {
			// HSL can only describe sRGB colors
			color = color.toGamut({ space: "srgb" });

			// OKLCH L always increases with HSL lightness, so we can do a binary search
			let min = 0;
			let max = 100;

			for (let i = 0; i < 20; i++) {
				let l = (min + max) / 2;
				color.set("l", l);

				if (color.get("oklch.l") < targetL) {
					min = l;
				}
				else {
					max = l;
				}
			}

			return color;
		},
	},
};

const params = new URLSearchParams(location.search);

// Set the base color via ?color=… (e.g. ?color=oklch(70% 0.16 205)), falling back
// to the picker's default when absent. Any CSS color the picker understands works.
const initialColor = params.get("color") || "oklch(70% 0.16 205)";

// Customize the stops via ?l=0.2,0.5,0.9 (L of each stop, in order).
// Descending values (e.g. ?l=0.9,0.5,0.2) produce a scale that gets darker instead.
const initialStops = parseStops(params.get("l")) ?? DEFAULT_STOPS;

// Stops picked for specific uses, by stop name, e.g. ?heading=70&heading-dark=30
// Uses without a param pick the stop closest to their default L.
const initialUsage = Object.fromEntries(Object.keys(USAGE_L).map(role => [
	role,
	Object.fromEntries(["light", "dark"].map(scheme => {
		let value = params.get(usageParam(role, scheme));
		let index = value ? getLevels(initialStops.length).indexOf(Number(value)) : -1;
		return [scheme, index > -1 ? index : null];
	})),
]));

// Which gamut badges to show on the tints, via ?badges=none or ?badges=beyond-p3
const GAMUT_BADGES = {
	none: "None",
	p3: "≥ P3",
	"beyond-p3": "> P3",
};
const DEFAULT_GAMUT_BADGES = "p3";
const initialGamutBadges = params.get("badges") in GAMUT_BADGES ? params.get("badges") : DEFAULT_GAMUT_BADGES;

// Restrict the visible scales via ?scales=id1,id2 (e.g. for demos or sharing).
// Unknown ids are ignored; the URL order also defines display order.
let only = params.get("scales");
const scales = only
	? Object.fromEntries(
		only.split(",")
			.map(id => id.trim())
			.filter(id => id in scaleDefs)
			.map(id => [id, scaleDefs[id]]),
	)
	: scaleDefs;

// Slider descriptors per scale, derived from each scale's param defs. Only scales that
// expose params get an entry; `paramValues` (in data) holds the live, editable values.
const paramDefs = Object.fromEntries(
	Object.entries(scales)
		.map(([id, scale]) => [
			id,
			Object.entries(getParams(scale)).map(([name, def]) => ({
				name,
				label: name.replace(/_/g, " "),
				step: 0.01,
				...def,
			})),
		])
		.filter(([, defs]) => defs.length > 0),
);

globalThis.app = createApp({
	compilerOptions: {
		isCustomElement (tag) {
			return tag.startsWith("color-");
		},
	},

	data () {
		return {
			swatches,
			paramDefs,
			// Live param values, keyed `scaleId.paramName`. Bound to the sliders and read by
			// getColor via `this` (each scale's getColor runs with its own values as `this`).
			paramValues: Object.fromEntries(
				Object.entries(paramDefs).map(([id, defs]) => [
					id,
					Object.fromEntries(defs.map(def => [def.name, def.default])),
				]),
			),
			initialColor,
			// Target L (0–1) of each stop. Always monotonic, in the direction of `increasing`.
			stops: [...initialStops],
			// Whether stops get "lighter" or "darker" as their number increases
			increasing: initialStops[0] > initialStops.at(-1) ? "darker" : "lighter",
			// Whether each stop has been set by hand. The rest are interpolated between those.
			touched: initialStops.map(() => false),
			// The L each stop has when none are set by hand, which defines how stops
			// that are not set by hand are spaced (see `interpolateStops()`)
			baseline: [...initialStops],
			// Which panels are open
			open: { stops: false, usage: false, ...readOpen() },
			MIN_STOPS,
			MAX_STOPS,
			// Index of the stop explicitly picked for each role, as `{ role: { light, dark } }`.
			// `null` means automatic, i.e. the stop closest to the role's default L (see `USAGE_L`).
			usage: initialUsage,
			color: null,
			darkMode: false,
			GAMUT_BADGES,
			gamutBadges: initialGamutBadges,
			// Maps each selected scale id to its weight (0–100). Weights always sum to 100.
			// Defaults are dropped if their scale is hidden by the ?scales= URL param.
			selected: Object.fromEntries(
				Object.entries({ clipped: 50, colormix: 50 }).filter(([id]) => id in scales),
			),
		};
	},

	computed: {
		/** The name of each stop. Parallel to `stops`. */
		levels () {
			return getLevels(this.stops.length);
		},

		/** The default stops, in the current direction. */
		defaultStops () {
			return this.increasing === "darker" ? DEFAULT_STOPS.toReversed() : DEFAULT_STOPS;
		},

		isDefaultStops () {
			return this.stops.join() === this.defaultStops.join() && !this.touched.includes(true);
		},

		/** What the stops are like, in a few words. Shown when their panel is closed. */
		stopsSummary () {
			let direction = this.increasing === "darker" ? "lighter → darker" : "darker → lighter";
			let ret = `${this.stops.length} stops, ${direction}, ${this.stops[0]} to ${this.stops.at(-1)}`;

			if (this.touched.includes(true)) {
				let values = this.stops.map((l, i) => `${this.levels[i]}: ${l}`).filter((_, i) => this.touched[i]);
				ret += `, set by hand: ${values.join(", ")}`;
			}

			return ret;
		},

		/** Which stop is used for what, in a few words. Shown when the panel is closed. */
		usageSummary () {
			return Object.entries(this.usageStops)
				.map(([role, { light, dark }]) => `${role} ${this.levels[light]}/${this.levels[dark]}`)
				.join(", ");
		},

		/** Whether the stops between the first and last are evenly spaced. */
		isEvenlyDistributed () {
			let even = resample([this.stops[0], this.stops.at(-1)], this.stops.length);
			// Allow for rounding
			return this.stops.every((l, i) => Math.abs(l - even[i]) < 0.002);
		},

		/** Index of the stop each role uses by default: the closest to its default L. */
		autoUsageStops () {
			return Object.fromEntries(Object.entries(USAGE_L).map(([role, { light, dark }]) => [
				role,
				{ light: closestStop(this.stops, light), dark: closestStop(this.stops, dark) },
			]));
		},

		/** Whether no stops have been explicitly picked for any role. */
		isDefaultUsage () {
			return Object.values(this.usage).every(({ light, dark }) => light === null && dark === null);
		},

		/** Index of the stop each role actually uses: the one picked for it, if any, otherwise the default. */
		usageStops () {
			return Object.fromEntries(Object.entries(this.autoUsageStops).map(([role, auto]) => [
				role,
				{
					light: this.usage[role].light ?? auto.light,
					dark: this.usage[role].dark ?? auto.dark,
				},
			]));
		},

		/**
		 * The L of the stops right before and after each stop, shown as ticks on its slider.
		 * Parallel to `stops`.
		 */
		neighbors () {
			return this.stops.map((_, i) => [this.stops[i - 1], this.stops[i + 1]].filter(l => l !== undefined));
		},

		scaleEntries () {
			if (!this.color) {
				return [];
			}

			return Object.entries(scales).map(([id, scale]) => {
				let tints = {};
				let base;

				// Reuse any tints already calculated for the same color, params and L
				let color = this.color;
				let params = JSON.stringify(this.paramValues[id]);
				let cache = tintCache[id];
				let cached = cache?.color === color && cache.params === params ? cache.tints : new Map();
				let byL = new Map();

				for (let [i, level] of this.levels.entries()) {
					let l = this.stops[i];
					let tint = cached.get(l);

					if (!tint) {
						// Run getColor with this scale's live param values as `this`, so a param-driven
						// scale can read them as `this.paramName`. Param-free scales ignore `this`.
						base ??= color.to(scale.space ?? DEFAULT_SPACE);
						tint = scale.getColor.call(this.paramValues[id], l, base.clone());

						// Gamut-relative spaces like oklch-p3 are slow to convert from, which everything
						// that displays the tint would have to do on every update, so do it once here
						tint = tint.to(DEFAULT_SPACE);
					}

					byL.set(l, tint);
					tints[level] = tint;
				}

				tintCache[id] = { color, params, tints: byL };

				return { id, name: scale.name, tints, cssVars: getCssVars(tints, this.usageStops) };
			});
		},

		selectedScales () {
			return this.scaleEntries.filter(s => s.id in this.selected);
		},

		/** Selected weights rounded to integers summing to exactly 100. */
		normalizedWeights () {
			let ids = Object.keys(this.selected);
			let result = {};
			let assigned = 0;
			ids.forEach((id, i) => {
				let w = i === ids.length - 1 ? 100 - assigned : Math.round(this.selected[id]);
				result[id] = w;
				assigned += w;
			});
			return result;
		},

		/**
		 * Produces a combo scale by weighted-mixing the tints of all selected scales.
		 * Uses sequential weighted mixing: for colors [c1, c2, …] with weights [w1, w2, …],
		 * start with c1, mix c2 at w2/(w1+w2), mix c3 at w3/(w1+w2+w3), etc.
		 */
		comboEntry () {
			if (this.selectedScales.length < 2) {
				return null;
			}

			let nw = this.normalizedWeights;
			let contributors = this.selectedScales.filter(s => nw[s.id] > 0);

			let tints = {};

			for (let level of this.levels) {
				let result = null;
				let totalWeight = 0;

				for (let scale of contributors) {
					let w = nw[scale.id];

					if (result === null) {
						result = scale.tints[level].clone();
						totalWeight = w;
					}
					else {
						totalWeight += w;
						result = result.mix(scale.tints[level], w / totalWeight);
					}
				}

				tints[level] = result;
			}

			let isEqual = new Set(this.selectedScales.map(s => nw[s.id])).size === 1;
			let name = isEqual
				? this.selectedScales.map(s => s.name).join(" + ")
				: this.selectedScales.map(s => `${nw[s.id]}% ${s.name}`).join(" + ");

			return { id: "combo", name, tints, cssVars: getCssVars(tints, this.usageStops), isCombo: true };
		},

		/** All scale entries (individual + combo) for a single v-for loop. */
		allScales () {
			if (this.comboEntry) {
				return [...this.scaleEntries, this.comboEntry];
			}
			return this.scaleEntries;
		},
	},

	methods: {
		onColorChange (e) {
			this.color = e.target.color;
		},

		// Apply a preset swatch by setting the picker's color; it then emits colorchange.
		pickSwatch (value) {
			this.$refs.input.color = value;
		},

		/** Change the number of stops, resampling the current L values to keep the curve's shape. */
		setStopCount (count) {
			if (!Number.isInteger(count)) {
				// Empty or mid-edit input
				return;
			}

			let last = this.stops.length - 1;
			this.stops = resample(this.stops, clamp(MIN_STOPS, count, MAX_STOPS));
			this.baseline = [...this.stops];
			this.touched = this.stops.map(() => false);

			// Move any picked stops to the stop that is now at the same relative position
			this.mapUsage(index => Math.round(index / last * (this.stops.length - 1)));
		},

		/**
		 * Update the stops explicitly picked for each role
		 * @param {(index: number) => number} fn Maps the old stop index to the new one
		 */
		mapUsage (fn) {
			for (let role in this.usage) {
				for (let scheme in this.usage[role]) {
					let index = this.usage[role][scheme];

					if (index !== null) {
						this.usage[role][scheme] = fn(index);
					}
				}
			}
		},

		/** Reflect state in the URL so that refreshing or sharing keeps it. Only includes what was actually customized. */
		updateURL: debounce(function () {
			let params = new URLSearchParams(location.search);
			let set = (name, value) => value === null ? params.delete(name) : params.set(name, value);

			if (this.color) {
				set("color", this.color.toString());
			}

			// The direction is not stored separately, the order of the stops implies it
			set("l", this.stops.join() === DEFAULT_STOPS.join() ? null : this.stops.join(","));

			for (let role in this.usage) {
				for (let scheme in this.usage[role]) {
					let index = this.usage[role][scheme];
					set(usageParam(role, scheme), index === null ? null : this.levels[index]);
				}
			}

			set("badges", this.gamutBadges === DEFAULT_GAMUT_BADGES ? null : this.gamutBadges);

			// Using replaceState so that e.g. dragging the picker doesn't spam history
			history.replaceState(null, "", "?" + params);
		}, 300),

		/**
		 * Set the L of a stop from one of its inputs.
		 * It can't go past other stops set by hand. Stops that are not are interpolated around it.
		 * @param {number} index
		 * @param {HTMLInputElement} input
		 */
		setStopL (index, input) {
			let l = input.valueAsNumber;

			if (Number.isNaN(l)) {
				return;
			}

			// Closest hand-set stops on either side, if any
			// (not lastIndexOf(true, index - 1): a negative index counts from the end)
			let before = this.stops[this.touched.slice(0, index).lastIndexOf(true)];
			let after = this.stops[this.touched.indexOf(true, index + 1)];
			let [min, max] = this.increasing === "darker" ? [after, before] : [before, after];
			l = clamp(min ?? 0, l, max ?? 1);

			this.touched[index] = true;
			this.stops[index] = l;
			this.interpolateStops();

			// It may have not been able to go as far as the input says
			input.value = l;
		},

		/** A stop is no longer set by hand, so it goes back to being interpolated. */
		clearStop (index) {
			this.touched[index] = false;
			this.interpolateStops();
		},

		/** Recalculate the stops that are not set by hand */
		interpolateStops () {
			let stops = interpolateStops(this.baseline, this.stops, this.touched);

			// Only assign what changed, so that only that gets recalculated
			for (let [i, l] of stops.entries()) {
				if (this.stops[i] !== l) {
					this.stops[i] = l;
				}
			}
		},

		/** Space the stops between the first and last evenly. */
		distributeStops () {
			this.baseline = resample([this.stops[0], this.stops.at(-1)], this.stops.length);

			// The stops in between are no longer where the user put them
			this.touched.fill(false, 1, -1);
			this.interpolateStops();
		},

		/** Remember whether a panel is open */
		setOpen (panel, open) {
			this.open[panel] = open;

			try {
				localStorage.setItem(OPEN_KEY, JSON.stringify(this.open));
			}
			catch {}
		},

		/**
		 * Pick the stop to use for a role.
		 * @param {string} role
		 * @param {"light" | "dark"} scheme
		 * @param {number} index Index of the stop
		 */
		setUsage (role, scheme, index) {
			this.usage[role][scheme] = index;
		},

		/** Go back to using the closest stop to the role's default L. */
		clearUsage (role, scheme) {
			this.usage[role][scheme] = null;
		},

		/** Go back to using the closest stop to each role's default L. */
		resetUsage () {
			this.mapUsage(() => null);
		},

		resetStops () {
			this.stops = [...this.defaultStops];
			this.baseline = [...this.stops];
			this.touched = this.stops.map(() => false);
		},

		toggleScale (id) {
			if (id in this.selected) {
				delete this.selected[id];
				this.rescale(this.selected, 100);
			}
			else {
				let share = 100 / (Object.keys(this.selected).length + 1);
				this.rescale(this.selected, 100 - share);
				this.selected[id] = share;
			}
		},

		/** The dragged slider is authoritative; siblings rescale to fill the remainder. */
		setWeight (id, weight) {
			let { [id]: _, ...others } = this.selected;
			this.rescale(others, 100 - weight);
			Object.assign(this.selected, others, { [id]: weight });
		},

		/** Scales the values of `weights` so they sum to `target`, mutating in place. */
		rescale (weights, target) {
			let keys = Object.keys(weights);
			if (keys.length === 0) {
				return;
			}
			let sum = keys.reduce((s, k) => s + weights[k], 0);
			for (let k of keys) {
				weights[k] = sum > 0 ? weights[k] * target / sum : target / keys.length;
			}
		},
	},

	watch: {
		// Flipping the direction flips the scale, so each stop number gets the L its mirror had
		increasing () {
			this.stops.reverse();
			this.baseline.reverse();
			this.touched.reverse();

			// Any picked stops keep pointing to the same tint
			this.mapUsage(index => this.stops.length - 1 - index);
		},

		darkMode (value) {
			document.documentElement.style.colorScheme = value ? "dark" : "";
		},

		color () {
			this.updateURL();
		},

		gamutBadges () {
			this.updateURL();
		},

		stops: {
			deep: true,
			handler () {
				this.updateURL();
			},
		},

		usage: {
			deep: true,
			handler () {
				this.updateURL();
			},
		},
	},
}).mount(document.body);
