/* A workout: its numbers, the weather, the route and what was measured along the way. */

const isWorkout = item => item?.metadata?.Type == "workout";

const workoutPace = kmh => {
	const seconds = Math.round(3600 / kmh);
	return `${Math.floor(seconds / 60)}′${String(seconds % 60).padStart(2, "0")}″`;
};

// workoutRoute returns the points of the route, that is written as Google does.
function workoutRoute(item) {
	const text = item?.metadata?.Route, points = [];
	if (typeof text != "string") return points;
	let at = 0, lat = 0, lon = 0;
	const next = () => {
		let value = 0, shift = 0, byte;
		do {
			byte = text.charCodeAt(at++) - 63;
			value |= (byte & 31) << shift;
			shift += 5;
		} while (byte >= 32 && at < text.length);
		return value & 1 ? ~(value >> 1) : value >> 1;
	};
	while (at < text.length) {
		lat += next();
		lon += next();
		points.push([lon / 1e5, lat / 1e5]);
	}
	return points;
}

// workoutPlace returns where one was after these seconds, or nothing if it isn't known.
function workoutPlace(item, route) {
	const times = String(item.metadata["Route times"] || "").split(",").map(Number);
	if (times.length != route.length) return () => null;
	let sum = 0;
	const when = times.map(t => sum += t);
	return seconds => {
		const next = when.findIndex(t => t >= seconds);
		if (next <= 0) return route[next < 0 ? route.length - 1 : 0];
		const part = (seconds - when[next - 1]) / Math.max(when[next] - when[next - 1], 1);
		return route[next].map((v, i) => route[next - 1][i] + (v - route[next - 1][i]) * part);
	};
}

function workoutBox(className, ...children) {
	const box = document.createElement('div');
	box.className = className;
	box.append(...children.filter(child => child || child === 0));
	return box;
}

// workoutFigure returns a value with its unit smaller.
function workoutFigure(className, text, color) {
	const [, value, unit] = String(text).match(/^(\S+)\s*(.*)$/) || [null, text, ""];
	const box = workoutBox(className, value);
	if (unit) {
		const small = document.createElement('small');
		small.innerText = unit;
		box.append(small);
	}
	if (color) box.style.setProperty('--c', `var(--w-${color})`);
	return box;
}

const workoutSky = [
	[/thunder|storm|hurricane|tornado/i, '<path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-1" /><path d="M13 14l-2 4h3l-2 4" />'],
	[/snow|sleet|hail/i, '<path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7" /><path d="M11 15v.01m0 3v.01m0 3v.01m4 -4v.01m0 3v.01" />'],
	[/rain|drizzle|showers/i, '<path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7" /><path d="M11 13v2m0 3v2m4 -5v2m0 3v2" />'],
	[/fog|haze|smoke|dust/i, '<path d="M7 16a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-12" /><path d="M5 20l14 0" />'],
	[/wind|blustery/i, '<path d="M5 8h8.5a2.5 2.5 0 1 0 -2.34 -3.24" /><path d="M3 12h15.5a2.5 2.5 0 1 1 -2.34 3.24" /><path d="M4 16h5.5a2.5 2.5 0 1 1 -2.34 3.24" />'],
	[/cloud/i, '<path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-12" />'],
	[/clear|fair/i, '<path d="M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" /><path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.400 -15.400l.7 .7m12.100 -.7l-.7 .7m0 11.400l.7 .7m-12.100 -.7l-.7 .7" />'],
	[/^$/, '<path d="M10 13.500a4 4 0 1 0 4 0v-8.500a2 2 0 0 0 -4 0v8.500" /><path d="M10 9l4 0" />'], // only the temperature is known
];

function workoutWeather(meta) {
	if (!meta.Temperature && !meta.Conditions) return null;
	const box = workoutBox('workout-weather');
	box.innerHTML = dayIcon(workoutSky.find(([words]) => words.test(meta.Conditions || ""))?.[1] || workoutSky[5][1]);
	const degrees = document.createElement('b');
	degrees.innerText = String(meta.Temperature || "").replace(" °C", "°");
	box.append(workoutBox('', degrees, workoutBox('workout-muted', [meta.Conditions, meta.Humidity && `Humidity ${meta.Humidity.replace(" ", "")}`].filter(Boolean).join(" · "))));
	return box;
}

// workoutMeasures returns what has a chart; what isn't a range starts from the bottom.
function workoutMeasures(item) {
	const meta = item.metadata, onFoot = /running|walking|hiking/i.test(item.data_text || "");
	const measures = [
		{ key: "Heart rate", unit: "bpm", color: "heart", average: meta["Heart rate"], range: true,
			extremes: meta["Heart rate min"] && meta["Heart rate max"] && [parseInt(meta["Heart rate min"]), parseInt(meta["Heart rate max"])] },
		onFoot ? { key: "Speed", name: "Pace", unit: "/km", color: "speed", average: meta.Pace?.replace(/^(\d+):(\d+)/, "$1′$2″"), write: workoutPace, still: 1.5 }
			: { key: "Speed", unit: "km/h", color: "speed", average: meta.Speed },
		{ key: "Cadence", unit: onFoot ? "spm" : "rpm", color: "cadence", average: meta.Cadence },
		{ key: "Power", unit: "W", color: "power", average: meta.Power },
		{ key: "Elevation", unit: "m", color: "elevation", average: meta["Elevation gain"] && `+${meta["Elevation gain"]}`, low: true },
	];
	return measures.map(measure => {
		const values = String(meta[`${measure.key} curve`] || "").split(",").map(v => v === "" ? null : Number(v));
		// below this one is standing still, and a pace has no meaning
		return { name: measure.key, write: v => Math.abs(v) < 20 && v % 1 ? v.toFixed(1) : Math.round(v), ...measure, values: values.map(v => v !== null && v < measure.still ? null : v) };
	}).filter(({ values }) => values.filter(v => v !== null).length > 1);
}

function workoutChart(measure, bars) {
	const { values, unit, write } = measure, known = values.filter(v => v !== null);
	const low = Math.min(...known), high = Math.max(...known), tall = 100, space = (high - low) * .08 || 1;
	const bottom = measure.range || measure.low ? low - space : 0, y = v => tall - (v - bottom) / (high - bottom) * tall;
	const count = Math.min(bars, values.length), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('viewBox', `0 0 ${count * 10} ${tall}`);
	svg.setAttribute('preserveAspectRatio', 'none');
	svg.setAttribute('role', 'img');
	svg.setAttribute('aria-label', `${measure.name}, from ${write(low)} to ${write(high)} ${unit}`);
	const parts = [];
	for (let i = 0; i < count; i++) {
		const part = values.slice(Math.floor(i * values.length / count), Math.floor((i + 1) * values.length / count)).filter(v => v !== null);
		if (!part.length) {
			parts.push(null);
			continue;
		}
		const from = Math.min(...part), to = Math.max(...part), average = part.reduce((a, b) => a + b) / part.length;
		const top = measure.range ? y(to) : y(average), end = measure.range ? y(from) : tall;
		const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
		const height = Math.max(end - top, 5);
		for (const [name, value] of Object.entries({ x: i * 10 + 2, y: Math.min(top, tall - height), width: 6, height, rx: 3, ry: Math.min(4, height / 2) })) rect.setAttribute(name, value);
		svg.append(rect);
		parts.push({ rect, text: measure.range && write(from) != write(to) ? `${write(from)}–${write(to)}` : write(average) });
	}
	const head = workoutBox('workout-chart-head', measure.name), average = document.createElement('span'), range = document.createElement('span');
	average.innerText = measure.average || "";
	average.style.color = 'var(--c)';
	range.className = 'workout-muted';
	// the slowest pace is the one of a pause
	const [min, max] = measure.extremes || [write(low), write(high)];
	range.innerText = measure.name == "Pace" ? `Best ${write(high)}` : `${min}–${max}`;
	head.append(average, range);
	const line = workoutBox('workout-line d-none'), value = workoutBox('workout-value d-none');
	const element = workoutBox('workout-chart', head, svg, line, value);
	element.style.setProperty('--c', `var(--w-${measure.color})`);

	const show = part => {
		const index = part === null ? -1 : Math.min(count - 1, Math.floor(part * count)), found = parts[index];
		svg.querySelector('.on')?.classList.remove('on');
		found?.rect.classList.add('on');
		line.classList.toggle('d-none', part === null);
		value.classList.toggle('d-none', part === null);
		if (part === null) return;
		const x = (index + .5) / count * element.clientWidth;
		line.style.left = `${x}px`;
		value.innerText = found ? `${found.text} ${unit}` : "–";
		value.style.left = `${Math.max(0, Math.min(element.clientWidth - value.offsetWidth, x - value.offsetWidth / 2))}px`;
	};
	return { element, show };
}

// workoutMap returns a map of its own, so that the one of the day stays where it is, and a function that moves the point on it.
function workoutMap(route, dark) {
	const element = workoutBox('workout-map');
	let map, point, place;
	const dot = (color, at) => {
		const el = workoutBox('workout-dot');
		el.style.setProperty('--c', color);
		return new mapboxgl.Marker({ element: el }).setLngLat(at).addTo(map);
	};
	const seen = new ResizeObserver(() => {
		if (!element.isConnected) {
			seen.disconnect();
			map?.remove();
			return;
		}
		if (map || !element.clientWidth) return;
		const bounds = new mapboxgl.LngLatBounds();
		route.forEach(at => bounds.extend(at));
		map = new mapboxgl.Map({
			container: element, style: 'mapbox://styles/mapbox/standard', bounds, fitBoundsOptions: { padding: 45, maxZoom: 16 }, cooperativeGestures: true,
			config: { basemap: { lightPreset: dark ? 'night' : 'day', theme: 'faded', showPointOfInterestLabels: false, showTransitLabels: false, show3dObjects: false } },
		});
		map.on('load', () => {
			map.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route } } });
			for (const [id, color, width] of [['route-edge', '#fff', 8], ['route', '#0a9cff', 5]]) {
				map.addLayer({
					id, type: 'line', source: 'route', slot: 'top', layout: { 'line-cap': 'round', 'line-join': 'round' },
					paint: { 'line-color': color, 'line-width': width, 'line-emissive-strength': 1, 'line-opacity': id == 'route' || !dark ? 1 : 0 },
				});
			}
		});
		dot('#ff3b30', route[route.length - 1]);
		dot('#34c759', route[0]);
		point = dot('#0a84ff', route[0]);
		move(place);
	});
	const move = at => {
		place = at;
		if (!point) return;
		point.getElement().style.display = at ? '' : 'none';
		if (at) point.setLngLat(at);
	};
	seen.observe(element);
	return { element, move };
}

// workoutPlayed returns what was playing during the workout: music, podcasts, and what was watched if one didn't go out.
async function workoutPlayed(item) {
	const start = dayTime(item), end = dayEnd(item);
	const { items } = await daySearch({
		classification: ["event", "media"], limit: 1000, sort: "ASC", strict_start_timestamp: true,
		start_timestamp: start.minus({ hours: 4 }).toISO(), end_timestamp: end.toISO(), // a podcast may have begun long before
	});
	return workoutPlays(workoutSpan(item), items || []);
}

const workoutSpan = item => ({ start: dayTime(item), end: dayEnd(item), out: item.metadata.Route || item.metadata.Place == "Outdoor" });

// workoutPlays finds among these things what was playing during a workout, or while moving. What is mostly outside that time isn't only of it.
function workoutPlays({ start, end, out }, items) {
	const played = [];
	for (const other of items) {
		const meta = other.metadata || {}, type = String(meta.Type || "").toLowerCase();
		const show = meta["Episode Show"] || meta.Audiobook, video = type == "movie" || type == "episode";
		if (!(type == "track" || meta.Track || show || meta.Episode && !video || video && !out)) continue;
		// a song that was ending as one began, or that began as one stopped, doesn't count
		const from = Math.max(dayTime(other).diff(start, 'seconds').seconds, 0), to = Math.min(dayEnd(other).diff(start, 'seconds').seconds, end.diff(start, 'seconds').seconds);
		const known = other.timespan && dayEnd(other) > dayTime(other);
		if (known ? to - from < 20 : dayTime(other) < start || dayTime(other) >= end) continue;
		const song = daySong(other);
		const [title, more] = video ? [meta.Show || other.data_text, meta.Show ? (other.data_text || "").replace(`${meta.Show} · `, "") : ""]
			: show ? [meta.Episode || meta["Audiobook Chapter"] || show, show] : [song.title, song.artist];
		const last = played[played.length - 1], length = dayEnd(other).diff(dayTime(other), 'seconds').seconds;
		const own = !known || type == "track" || !!meta.Track || to - from >= length / 2 ? [other.id] : [];
		// paused and taken up again
		if (last && last.title == title && last.more == more) {
			last.to = Math.max(last.to, to);
			last.own.push(...own);
		} else played.push({ title, more, from, to: known ? to : from, video, item: other, own });
	}
	return played;
}

function workoutPlayedElement(played, touch) {
	const list = workoutBox('workout-played-list');
	const tiles = played.map(({ title, more, from, to, video, item }) => {
		const cover = dayImage(dayCover(item), video ? dayIcons.video : dayIcons.music);
		cover.classList.toggle('day-image-square', !video);
		const a = document.createElement('a'), name = document.createElement('b');
		a.href = `/items/${item.repo_id}/${item.id}`;
		a.className = 'workout-play';
		name.innerText = title;
		a.append(cover, workoutBox('workout-play-text', name, workoutBox('workout-muted', more)));
		a.addEventListener('pointerenter', () => touch((from + to) / 2));
		a.addEventListener('pointerleave', () => touch(null));
		list.append(a);
		return a;
	});
	const show = seconds => tiles.forEach((tile, i) => {
		const on = seconds !== null && played[i].from <= seconds && seconds < played[i].to;
		if (on && !tile.classList.contains('on')) list.scrollTo({ left: tile.offsetLeft - list.offsetLeft - (list.clientWidth - tile.offsetWidth) / 2, behavior: 'smooth' });
		tile.classList.toggle('on', on);
	});
	return { element: workoutBox('workout-played', workoutBox('workout-chart-head', played.every(p => p.video) ? "Watching" : "Listening to"), list), show };
}

function workoutElement(item) {
	const meta = item.metadata, dark = !!document.querySelector('html[data-bs-theme="dark"], body[data-bs-theme="dark"]');
	const start = dayTime(item), seconds = Math.max(dayEnd(item).diff(start, 'seconds').seconds, 1);
	const icon = workoutBox('workout-icon');
	icon.innerHTML = dayIcons[dayWorkouts.find(([words]) => words.test(item.data_text))?.[1] || "workout"];
	const head = workoutBox('workout-head', icon, workoutBox('',
		workoutBox('workout-title', item.data_text || "Workout"),
		workoutBox('workout-muted', [dayClock(start), meta.Place, meta.Source].filter(Boolean).join(" · "))), workoutWeather(meta));

	const heroes = [
		[meta.Duration || (meta.Minutes && `${meta.Minutes} min`), "time"],
		[meta.Kilometers && `${meta.Kilometers} km`, "distance"],
		[meta.Calories && `${meta.Calories} kcal`, "energy"],
	].filter(([value]) => value).map(([value, color]) => workoutFigure('workout-hero', value, color));

	const measures = workoutMeasures(item), charted = measures.map(m => m.name);
	const names = {
		"Heart rate": "Average heart rate", Pace: "Average pace", Speed: "Average speed", "Elevation gain": "Climbed", "Elevation loss": "Descended", "Speed max": "Top speed", Steps: "Steps", Strokes: "Strokes",
		"Flights climbed": "Flights", Laps: "Laps", Paused: "Paused", "Total calories": "Total energy", Cadence: "Cadence", Power: "Average power", "Power max": "Top power", "Stride length": "Stride",
		"Ground contact time": "Ground contact", "Vertical oscillation": "Oscillation", METs: "METs",
	};
	const tiles = Object.entries(names).filter(([key]) => meta[key] && !charted.includes(key) && !(key == "Elevation gain" && charted.includes("Elevation")) && !(key == "Power max" && charted.includes("Power")))
		.map(([key, name]) => {
			const tile = workoutFigure('workout-tile', key == "Total calories" ? `${meta[key]} kcal` : key == "Steps" ? Number(meta[key]).toLocaleString('en') : meta[key]);
			tile.prepend(workoutBox('workout-muted', name));
			return tile;
		});
	if (meta.Effort) {
		const effort = parseInt(meta.Effort), bars = workoutBox('workout-effort', ...Array.from({ length: 10 }, (_, i) => {
			const bar = document.createElement('i');
			bar.classList.toggle('on', i < effort);
			return bar;
		}));
		tiles.unshift(workoutBox('workout-tile', workoutBox('workout-muted', "Effort"), String(effort), bars));
	}

	const route = workoutRoute(item), map = route.length > 1 ? workoutMap(route, dark) : null, placeAt = workoutPlace(item, route);
	const charts = measures.map(measure => workoutChart(measure, 72)), box = workoutBox('workout-charts', ...charts.map(c => c.element));
	let playing = null, hovered = false;
	const show = part => {
		box.classList.toggle('workout-touched', part !== null);
		charts.forEach(chart => chart.show(part));
		if (part === null || !hovered) playing?.show(part === null ? null : part * seconds);
		map?.move(part === null ? null : placeAt(part * seconds));
		time.innerText = part === null ? "0:00" : "";
		now.innerText = part === null ? "" : clock(part * seconds);
	};
	const clock = s => (s >= 3600 ? [s / 3600, s / 60 % 60, s % 60] : [s / 60, s % 60]).map((v, i) => i ? String(Math.floor(v)).padStart(2, "0") : Math.floor(v)).join(":");
	const time = document.createElement('span'), now = document.createElement('b'), end = document.createElement('span');
	end.innerText = clock(seconds);
	if (charts.length) {
		box.append(workoutBox('workout-axis', time, now, end));
		let at = null;
		box.tabIndex = 0;
		box.setAttribute('aria-label', "Charts, use the arrows to move along the workout");
		box.addEventListener('pointermove', event => {
			const { left, width } = charts[0].element.getBoundingClientRect();
			show(at = Math.max(0, Math.min(1, (event.clientX - left) / width)));
		});
		box.addEventListener('pointerleave', () => show(at = null));
		box.addEventListener('blur', () => show(at = null));
		box.addEventListener('keydown', event => {
			const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
			if (!by) return;
			event.preventDefault();
			show(at = Math.max(0, Math.min(1, (at ?? 0) + by / 72)));
		});
	}
	show(null);

	const side = map || tiles.length ? workoutBox('workout-side', map?.element, tiles.length ? workoutBox('workout-tiles', ...tiles) : null) : null;
	const body = workoutBox('workout-body', side, charts.length ? box : null);
	body.classList.toggle('workout-two', !!side && charts.length > 0);
	const element = workoutBox('workout', head, workoutBox('workout-heroes', ...heroes), body);
	workoutPlayed(item).then(played => {
		if (!played.length) return;
		playing = workoutPlayedElement(played, at => {
			hovered = at !== null; // the list stays still under the pointer
			show(at === null ? null : at / seconds);
		});
		element.append(playing.element);
	}).catch(err => console.error("what was playing during the workout:", err));
	return element;
}
