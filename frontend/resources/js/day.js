// A day read from left to right (the Today and Timeline pages).

const daySessionGap = 30;  // minutes without music (or episodes) after which a new session begins
const dayPhotoGap = 60;    // the same, for photos
const dayMargin = 6;       // hours around the day, to see whole the sessions that go past midnight
const dayMaxPoints = 2000; // of the path on the map
const dayClasses = ["media", "event", "collection", "message", "email", "social", "note", "document", "bookmark", "page_view"];
const dayIcon = paths => `<svg xmlns="http://www.w3.org/2000/svg" class="icon" width="24" height="24" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const dayIcons = {
	train: dayIcon('<path d="M21 13c0 -3.87 -3.37 -7 -10 -7h-8" /><path d="M3 15h16a2 2 0 0 0 2 -2" /><path d="M3 6v5h17.5" /><path d="M3 10l0 4" /><path d="M8 11l0 -5" /><path d="M13 11l0 -4.5" /><path d="M3 19l18 0" />'),
	plane: dayIcon('<path d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2 -7h-4l-2 2h-3l2 -4l-2 -4h3l2 2h4l-2 -7h3l4 7" />'),
	music: dayIcon('<path d="M3 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /><path d="M13 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /><path d="M9 17v-13h10v13" /><path d="M9 8h10" />'),
	video: dayIcon('<path d="M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12" /><path d="M8 4l0 16" /><path d="M16 4l0 16" /><path d="M4 8l4 0" /><path d="M4 16l4 0" /><path d="M4 12l16 0" /><path d="M16 8l4 0" /><path d="M16 16l4 0" />'),
	message: dayIcon('<path d="M21 14l-3 -3h-7a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1h9a1 1 0 0 1 1 1v10" /><path d="M14 15v2a1 1 0 0 1 -1 1h-7l-3 3v-10a1 1 0 0 1 1 -1h2" />'),
	other: dayIcon('<path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12" /><path d="M16 3v4" /><path d="M8 3v4" /><path d="M4 11h16" />'),
};

let dayRequest = 0; // to ignore the answers for a day that was already left

// without a known time zone (or with UTC, which is what many apps save instead) the local one is the best guess
const dayTime = item => DateTime.fromISO(item.timestamp, { setZone: !!(item.time_offset || item.time_offset_origin) });
const dayEnd = item => item.timespan ? DateTime.fromISO(item.timespan, { setZone: !!(item.time_offset || item.time_offset_origin) }) : dayTime(item);
const dayClock = dt => dt.toFormat("HH:mm");
const dayCount = (n, word) => `${n.toLocaleString('en')} ${word}${n == 1 ? "" : "s"}`;

tlz.pageControllers["/pages/today.html"] = {
	async render() {
		const today = DateTime.now().startOf('day');
		// the data arrives at night: until then there is at most what was done after midnight
		const morning = 6;
		const begun = (await loadDay(today)).some(card => card.start.hour >= morning);
		const date = begun ? today : await dayNear(today, "prev") || today;
		await showDay(date);
		showPastYears(date);
	},
	unload: () => dayRequest++,
};

tlz.pageControllers["/pages/timeline.html"] = {
	async render() {
		const asked = DateTime.fromISO(queryParam("date") || "");
		const today = DateTime.now().startOf('day');
		await showDay(asked.isValid ? asked.startOf('day') : await dayNear(today.plus({ days: 1 }), "prev") || today);
	},
	unload: () => dayRequest++,
};

function daySearch(params) {
	return app.SearchItems({ repo: tlz.openRepos[0].instance_id, ...params });
}

// dayNear returns the closest day before (or after) this one that has something.
async function dayNear(date, direction) {
	const back = direction == "prev", tries = 10;
	for (let i = 0; i < tries; i++) {
		const { items } = await daySearch({
			classification: dayClasses, limit: 1, sort: back ? "DESC" : "ASC",
			strict_start_timestamp: true,
			...(back ? { end_timestamp: date.toISO() } : { start_timestamp: date.plus({ days: 1 }).toISO() }),
		});
		if (!items?.length) return null;
		const found = dayTime(items[0]).setZone('local', { keepLocalTime: true }).startOf('day');
		// all it has may be the end of an evening that began the day before
		if ((await loadDay(found)).length) return found;
		date = found;
	}
	return null;
}

async function loadDay(date, limit = 5000) {
	const next = date.plus({ days: 1 });
	const { items } = await daySearch({
		classification: dayClasses, limit, related: 1, sort: "ASC",
		start_timestamp: date.minus({ hours: dayMargin }).toISO(),
		end_timestamp: next.plus({ hours: dayMargin }).toISO(),
		strict_start_timestamp: true,
		relations: [{ not: true, relation_label: "motion" }],
	});
	const cards = dayCards((items || []).filter(item => item.timestamp));
	// what began before midnight belongs to the day before, even if it ended today
	const iso = date.toISODate();
	return cards.filter(card => card.start.toISODate() == iso);
}

// dayCards puts together the items that are the same thing: an evening of music, the photos of
// a walk, the messages with someone.
function dayCards(items) {
	const cards = [], open = {};
	const add = (item, kind, key, gap) => {
		const start = dayTime(item), end = dayEnd(item);
		let card = open[key];
		const sameDay = card?.start.toISODate() == start.toISODate();
		if (!card || (gap ? start.diff(card.end, 'minutes').minutes > gap || (kind == "photos" && !sameDay) : !sameDay)) {
			card = open[key] = { kind, items: [], start, end };
			cards.push(card);
		}
		card.items.push(item);
		if (end > card.end) card.end = end;
	};
	for (const item of items) {
		const meta = item.metadata || {};
		const type = String(meta.Type || "").toLowerCase();
		if (item.classification == "media") {
			add(item, "photos", "photos", dayPhotoGap);
		} else if (["message", "email", "social"].includes(item.classification)) {
			const people = dayPeople(item).map(p => p.id).sort().join();
			add(item, "messages", "messages " + people);
		} else if (item.classification == "event" && (type == "track" || meta.Track)) {
			add(item, "music", "music", daySessionGap);
		} else if (item.classification == "event" && type == "episode") {
			add(item, "video", "show " + (meta.Show || item.id), daySessionGap);
		} else if (item.classification == "event" && type == "movie") {
			add(item, "video", "movie " + item.id);
		} else if (meta.From && meta.To) {
			add(item, "trip", "trip " + item.id);
		} else {
			add(item, "other", "other " + item.id);
		}
	}
	return cards;
}

// dayPeople returns who else is in the conversation, besides the owner.
function dayPeople(item) {
	const people = new Map();
	for (const p of [item.entity, ...(item.related || []).filter(r => ["sent", "cc"].includes(r.label)).map(r => r.to_entity)]) {
		if (p && p.id != 1) people.set(p.id, p);
	}
	return [...people.values()];
}

function dayCover(item) {
	const meta = item.metadata || {}, type = String(meta.Type || "").toLowerCase();
	const title = (item.data_text || "").split("\n")[0].replace(/ \(\d{4}\)$/, "");
	// only what the cover depends on, so that the songs of an album have the same one
	const what = {
		movie: { title, year: meta.Year || "" },
		episode: { show: meta.Show || "" },
		track: { artist: meta.Artist || "", album: meta.Album || "" },
	}[type] || { title };
	return "/cover?" + new URLSearchParams({ type, ...what });
}

function daySong(item) {
	const artist = item.metadata?.Artist || "";
	const text = item.data_text || item.metadata?.Track || "";
	return { artist, title: artist && text.startsWith(artist + " – ") ? text.slice(artist.length + 3) : text };
}

function dayMostly(names) {
	const count = {};
	names.filter(Boolean).forEach(n => count[n] = (count[n] || 0) + 1);
	const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
	return top && (top[1] == names.length ? top[0] : top[1] > 1 ? `mostly ${top[0]}` : "");
}

// dayDescribe returns the title and the smaller text of a card.
function dayDescribe(card) {
	const item = card.items[0], meta = item?.metadata || {}, n = card.items.length;
	switch (card.kind) {
	case "photos": {
		const videos = card.items.filter(i => i.data_type?.startsWith("video/")).length;
		return [[n - videos && dayCount(n - videos, "photo"), videos && dayCount(videos, "video")].filter(Boolean).join(", "), ""];
	}
	case "music":
		return [dayCount(n, "song"), dayMostly(card.items.map(i => daySong(i).artist))];
	case "video":
		if (meta.Show) {
			const number = meta.Season !== undefined && meta.Episode !== undefined ? `${meta.Season}x${String(meta.Episode).padStart(2, "0")}` : "";
			return [meta.Show, n > 1 ? dayCount(n, "episode") : number];
		}
		return [item.data_text || "", ""];
	case "trip":
		return [`${meta.From} → ${meta.To}`, [meta.Carrier, meta.Number].filter(Boolean).join(" ")];
	case "messages":
		return [dayPeople(item).map(p => p.name || p.attribute?.value).filter(Boolean).slice(0, 3).join(", ") || "Notes to self", dayCount(n, "message")];
	case "map":
		return [`${Math.round(card.km).toLocaleString('en')} km`, ""];
	default:
		return [maxlenStr((item.data_text || item.filename || tlz.itemClassIconAndLabel(item)?.label || "").split("\n")[0], 80), item.data_source_title || ""];
	}
}

function dayImage(src, fallback) {
	const box = document.createElement('span');
	box.className = 'day-image';
	const img = new Image();
	img.alt = "";
	img.loading = "lazy";
	img.addEventListener('error', () => {
		box.classList.add('day-no-image');
		box.innerHTML = fallback || "";
	}, { once: true });
	if (src) {
		img.src = src;
		box.append(img);
	} else {
		box.classList.add('day-no-image');
		box.innerHTML = fallback || "";
	}
	return box;
}

const dayPhoto = item => dayImage(item.data_type?.startsWith("image/") || item.data_type?.startsWith("video/")
	? itemImgSrc(item, true) : "", dayIcons.video);

// dayArt returns the picture of a card.
function dayArt(card) {
	const art = document.createElement('span');
	art.className = `day-art day-art-${card.kind}`;
	switch (card.kind) {
	case "photos": {
		// spread over the time of the card, so that they are not all of the same moment
		const show = card.items.length >= 5 ? 5 : card.items.length >= 3 ? 3 : card.items.length;
		art.dataset.count = show;
		for (let i = 0; i < show; i++) {
			art.append(dayPhoto(card.items[Math.floor(i * card.items.length / show)]));
		}
		break;
	}
	case "music": {
		const covers = [...new Set(card.items.map(dayCover))];
		const show = covers.length >= 4 ? 4 : 1;
		art.dataset.count = show;
		covers.slice(0, show).forEach(src => art.append(dayImage(src, dayIcons.music)));
		break;
	}
	case "video":
		art.append(dayImage(dayCover(card.items[0]), dayIcons.video));
		break;
	case "trip": {
		const plane = card.items[0].data_source_name == "airtrail" || card.items[0].data_source_name == "flighty";
		art.innerHTML = plane ? dayIcons.plane : dayIcons.train;
		break;
	}
	case "messages": {
		const people = dayPeople(card.items[0]).slice(0, 3);
		art.innerHTML = people.length ? people.map(p => avatar(true, p, "avatar-lg")).join("") : dayIcons.message;
		break;
	}
	default:
		art.innerHTML = dayIcons.other;
	}
	return art;
}

function dayCardElement(card) {
	const [title, detail] = dayDescribe(card);
	const isMap = card.kind == "map"; // the map is used in place, so it isn't a button
	const el = document.createElement(isMap ? 'div' : 'button');
	el.className = `day-card day-card-${card.kind}`;
	if (!isMap) {
		el.type = "button";
		el.setAttribute('aria-expanded', 'false');
		el.setAttribute('aria-controls', 'day-detail');
	}
	const text = document.createElement('span');
	text.className = 'day-text';
	const time = document.createElement('span'), name = document.createElement('span'), more = document.createElement('span');
	time.className = 'day-time';
	const long = card.end.diff(card.start, 'minutes').minutes >= 1;
	time.innerText = dayClock(card.start) + (long ? ` – ${dayClock(card.end)}` : "");
	name.className = 'day-name';
	name.innerText = title;
	more.className = 'day-more';
	more.innerText = detail || "";
	text.append(time, name, more);
	el.append(isMap ? card.element : dayArt(card), text);
	if (card.kind == "photos") {
		el.style.setProperty('--wide', card.items.length >= 5 ? 2.1 : card.items.length >= 3 ? 1.7 : card.items.length == 2 ? 1.5 : 1.25);
	}
	if (!isMap) {
		el.addEventListener('click', () => openDayCard(el, card));
	}
	return el;
}

function openDayCard(el, card) {
	const detail = $('#day-detail');
	const close = el.getAttribute('aria-expanded') == 'true';
	$$('.day-card[aria-expanded="true"]').forEach(other => other.setAttribute('aria-expanded', 'false'));
	detail.replaceChildren();
	detail.classList.toggle('d-none', close);
	if (close) return;
	el.setAttribute('aria-expanded', 'true');

	const link = item => {
		const a = document.createElement('a');
		a.href = `/items/${item.repo_id}/${item.id}`;
		return a;
	};
	if (card.kind == "photos") {
		detail.className = 'day-detail day-detail-photos';
		for (const item of card.items) {
			const a = link(item);
			a.setAttribute('aria-label', `Photo, ${dayClock(dayTime(item))}`);
			a.append(dayPhoto(item));
			detail.append(a);
		}
	} else if (card.kind == "music" || card.kind == "video") {
		detail.className = 'day-detail day-detail-list';
		for (const item of card.items) {
			const a = link(item);
			const song = daySong(item), meta = item.metadata || {};
			const lines = card.kind == "music" ? [dayClock(dayTime(item)), song.title, song.artist]
				: [`${dayClock(dayTime(item))} – ${dayClock(dayEnd(item))}`, (item.data_text || "").replace(`${meta.Show} · `, ""), meta.Player || ""];
			const text = document.createElement('span');
			text.className = 'day-text';
			["day-time", "day-name", "day-more"].forEach((name, i) => {
				const line = document.createElement('span');
				line.className = name;
				line.innerText = lines[i];
				text.append(line);
			});
			const image = dayImage(dayCover(item), dayIcons[card.kind]);
			image.classList.toggle('day-image-square', card.kind == "music");
			a.append(image, text);
			detail.append(a);
		}
	} else {
		detail.className = 'day-detail';
		for (const item of card.kind == "messages" ? [card.items] : card.items.map(i => [i])) {
			const shown = itemMiniDisplay(item, { noMap: true }).element || itemContentElement(item[0], { maxLength: 1024 });
			detail.append(shown);
			if (card.kind != "messages") {
				const a = link(item[0]);
				a.innerText = "Open";
				a.className = 'btn btn-sm mt-3';
				detail.append(a);
			}
		}
	}
	activateTooltips();
	detail.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function dayDistance([lon1, lat1], [lon2, lat2]) {
	const rad = Math.PI / 180, diameter = 12742;
	const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
		+ Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
	return diameter * Math.asin(Math.sqrt(a));
}

// loadDayPath returns the card with the path of the day, or nothing if it was spent in one place.
async function loadDayPath(date) {
	const range = {
		classification: ["location"], flat: true, strict_start_timestamp: true,
		start_timestamp: date.toISO(), end_timestamp: date.plus({ days: 1 }).toISO(),
	};
	const [{ geojson }, { items: first }, { items: last }] = await Promise.all([
		daySearch({ ...range, geojson: true, sort: "ASC", limit: -1 }),
		daySearch({ ...range, sort: "ASC", limit: 1 }),
		daySearch({ ...range, sort: "DESC", limit: 1 }),
	]);
	const points = geojson ? JSON.parse(geojson).geometry.coordinates : [];
	if (points.length < 2 || !first?.length || !last?.length) return null;

	// a phone that stays still seems to move a little: only steps of some length count
	const step = 0.1; // km
	let km = 0;
	const path = [points[0]];
	for (const point of points) {
		const distance = dayDistance(path[path.length - 1], point);
		if (distance >= step) {
			km += distance;
			path.push(point);
		}
	}
	if (km < 1) return null;
	const every = Math.ceil(path.length / dayMaxPoints);
	const line = path.filter((_, i) => i % every == 0 || i == path.length - 1);

	const element = cloneTemplate('#map-container');
	element.classList.remove('ratio');
	element.classList.add('day-art');
	$('.map-placeholder', element).innerText = "";
	tlz.map.tl_containers.set(element, () => {
		if (tlz.map.hasControl(tlz.map.tl_navControl)) {
			tlz.map.removeControl(tlz.map.tl_navControl); // the map is too small for the buttons
		}
		if (tlz.map.getSource('day-path')) {
			tlz.map.tl_removeLayer('day-path');
			tlz.map.tl_removeSource('day-path');
		}
		tlz.map.tl_addSource('day-path', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } } });
		tlz.map.tl_addLayer({
			id: 'day-path', type: 'line', source: 'day-path', slot: 'top',
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#0f6e56', 'line-width': 4, 'line-emissive-strength': 1 },
		});
		const bounds = new mapboxgl.LngLatBounds();
		line.forEach(point => bounds.extend(point));
		tlz.map.fitBounds(bounds, { padding: 45, maxZoom: 15, duration: 0 });
	});
	return { kind: "map", items: [], start: dayTime(first[0]), end: dayTime(last[0]), km, element };
}

async function showDay(date) {
	const request = ++dayRequest;
	$('#day-title').innerText = date.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, { locale: 'en-GB' });
	if ($('#day-date')) {
		$('#day-date').value = date.toISODate();
		$('#day-date').max = DateTime.now().toISODate();
		$('[data-day="next"]').disabled = date.toISODate() >= DateTime.now().toISODate();
	}
	$('#day-detail').classList.add('d-none');
	$('#day-detail').replaceChildren();
	$('#day-track').classList.add('day-loading');

	const [cards, path] = await Promise.all([
		loadDay(date),
		loadDayPath(date).catch(err => console.error("Loading the path of the day:", err)),
	]);
	if (request != dayRequest) return; // another day was asked for in the meantime
	cards.sort((a, b) => a.start - b.start);
	if (path) {
		cards.unshift(path); // it's about the whole day
	}
	$('#day-track').replaceChildren(...cards.map(dayCardElement));
	$('#day-track').classList.remove('day-loading');
	$('#day-track').scrollLeft = 0;
	$('#day-track').classList.toggle('d-none', !cards.length);
	$('#day-empty').classList.toggle('d-none', cards.length > 0);
}

async function goToDay(date) {
	history.pushState(null, null, `/timeline?date=${date.toISODate()}`);
	await showDay(date);
}

on('click', '[data-day]', async event => {
	const current = DateTime.fromISO($('#day-date').value);
	const direction = event.target.closest('[data-day]').dataset.day;
	const date = await dayNear(current, direction);
	if (date && date <= DateTime.now()) {
		await goToDay(date);
	}
});

on('change', '#day-date', event => {
	const date = DateTime.fromISO(event.target.value);
	if (date.isValid) {
		goToDay(date);
	}
});

// showPastYears shows the same day in the years before.
async function showPastYears(date) {
	const request = dayRequest;
	const { items: first } = await daySearch({ classification: dayClasses, limit: 1, sort: "ASC" });
	if (!first?.length) return;
	const oldest = Math.max(dayTime(first[0]).year, date.year - 40);
	const best = ["photos", "trip", "video", "messages", "music", "other"];
	for (let year = date.year - 1; year >= oldest; year--) {
		const day = date.set({ year });
		if (day.day != date.day) continue; // 29 February
		const cards = await loadDay(day, 1000);
		if (request != dayRequest) return;
		if (!cards.length) continue;
		cards.sort((a, b) => best.indexOf(a.kind) - best.indexOf(b.kind) || b.items.length - a.items.length);

		const el = document.createElement('a');
		el.className = 'day-year';
		el.href = `/timeline?date=${day.toISODate()}`;
		const title = document.createElement('span'), text = document.createElement('span');
		title.className = 'day-name';
		title.innerText = year;
		text.className = 'day-more';
		text.innerText = [...new Map(cards.map(c => [c.kind, c])).values()].slice(0, 2).map(c => dayDescribe(c)[0]).join(", ");
		el.append(dayArt(cards[0]), title, text);
		$('#past-years').append(el);
		$('#past-years-section').classList.remove('d-none');
	}
}
