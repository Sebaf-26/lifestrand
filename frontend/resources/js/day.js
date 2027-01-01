// A day read from left to right (the Today and Timeline pages).

const dayMomentGap = 30;   // minutes with nothing after which a new moment begins
const dayMomentLong = 180; // minutes after which a moment is divided, if there is a shorter pause to do it
const dayMoveLate = 3;     // minutes after the last known position of a movement in which one may still be on the way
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
	run: dayIcon('<path d="M12 4a1 1 0 1 0 2 0a1 1 0 0 0 -2 0" /><path d="M4 17l5 1l.75 -1.5" /><path d="M15 21v-4l-4 -3l1 -6" /><path d="M7 12v-3l5 -1l3 3l3 1" />'),
	walk: dayIcon('<path d="M12 4a1 1 0 1 0 2 0a1 1 0 0 0 -2 0" /><path d="M7 21l3 -4" /><path d="M16 21l-2 -4l-3 -3l1 -6" /><path d="M6 12l2 -3l4 -1l3 3l3 1" />'),
	bike: dayIcon('<path d="M2 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /><path d="M16 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /><path d="M12 19v-4l-3 -3l5 -4l2 3h3" /><path d="M16 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />'),
	swim: dayIcon('<path d="M15 9a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M6 11l4 -2l3.5 3l-1.5 2" /><path d="M3 16.75a2.4 2.4 0 0 0 1 .25a2.4 2.4 0 0 0 2 -1a2.4 2.4 0 0 1 2 -1a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 2 -1a2.4 2.4 0 0 1 2 -1a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 1 -.25" />'),
	weights: dayIcon('<path d="M2 12h1" /><path d="M6 8h-2a1 1 0 0 0 -1 1v6a1 1 0 0 0 1 1h2" /><path d="M6 7v10a1 1 0 0 0 1 1h1a1 1 0 0 0 1 -1v-10a1 1 0 0 0 -1 -1h-1a1 1 0 0 0 -1 1z" /><path d="M9 12h6" /><path d="M15 7v10a1 1 0 0 0 1 1h1a1 1 0 0 0 1 -1v-10a1 1 0 0 0 -1 -1h-1a1 1 0 0 0 -1 1z" /><path d="M18 8h2a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-2" /><path d="M22 12h-1" />'),
	workout: dayIcon('<path d="M3 12h4l3 8l4 -16l3 8h4" />'),
	group: dayIcon('<path d="M10 13a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /><path d="M8 21v-1a2 2 0 0 1 2 -2h4a2 2 0 0 1 2 2v1" /><path d="M15 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /><path d="M17 10h2a2 2 0 0 1 2 2v1" /><path d="M5 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /><path d="M3 13v-1a2 2 0 0 1 2 -2h2" />'),
	move: dayIcon('<path d="M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /><path d="M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4z" /><path d="M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.500" />'),
	other: dayIcon('<path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12" /><path d="M16 3v4" /><path d="M8 3v4" /><path d="M4 11h16" />'),
};

// which icon a workout gets, by the words in its name
const dayWorkouts = [[/running/i, "run"], [/walking|hiking/i, "walk"], [/cycling/i, "bike"], [/swimming|water/i, "swim"], [/strength|training|hiit/i, "weights"]];

let dayPoints = [];  // the positions of the day that is shown: longitude, latitude, time
let dayRequest = 0; // to ignore the answers for a day that was already left

// without a known time zone (or with UTC, which is what many apps save instead) the local one is the best guess
const dayTime = item => DateTime.fromISO(item.timestamp, { setZone: !!(item.time_offset || item.time_offset_origin) });
const dayEnd = item => item.timespan ? DateTime.fromISO(item.timespan, { setZone: !!(item.time_offset || item.time_offset_origin) }) : dayTime(item);
const dayClock = dt => dt.toFormat("HH:mm");
const dayPeriod = ({ start, end }) => dayClock(start) + (end.diff(start, 'minutes').minutes >= 1 ? ` – ${dayClock(end)}` : "");

const dayPage = {
	load() {
		$('body').classList.add('layout-fluid');
	},
	unload() {
		dayRequest++;
		$('body').classList.remove('layout-fluid');
	},
};

tlz.pageControllers["/pages/today.html"] = {
	...dayPage,
	async render() {
		const today = DateTime.now().startOf('day');
		await showDay(today);
		showPastYears(today);
	},
};

tlz.pageControllers["/pages/timeline.html"] = {
	...dayPage,
	async render() {
		const asked = DateTime.fromISO(queryParam("date") || "");
		const today = DateTime.now().startOf('day');
		await showDay(asked.isValid ? asked.startOf('day') : await dayNear(today.plus({ days: 1 }), "prev") || today);
	},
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

// loadDay returns the moments of the day; what is known of the movements is added to them
// by movesOutside, which leaves out what was done in the things it's given.
async function loadDay(date, movesOutside = () => [], limit = 5000) {
	const next = date.plus({ days: 1 });
	const { items } = await daySearch({
		classification: dayClasses, limit, related: 1, sort: "ASC",
		start_timestamp: date.minus({ hours: dayMargin }).toISO(),
		end_timestamp: next.plus({ hours: dayMargin }).toISO(),
		strict_start_timestamp: true,
		relations: [{ not: true, relation_label: "motion" }],
	});
	const things = (items || []).filter(item => item.timestamp && item.metadata?.Kind != 'thread' && !['homelab', 'github'].includes(item.metadata?.Type)).map(dayThing);
	// what was playing during a workout, or while moving, is seen there
	const hear = (during, span) => {
		const heard = new Set();
		for (const thing of during) {
			thing.played = workoutPlays(span(thing), things.map(t => t.item));
			thing.played.forEach(({ own }) => own.forEach(id => heard.add(id)));
		}
		things.splice(0, things.length, ...things.filter(t => !heard.has(t.item.id)));
	};
	hear(things.filter(t => t.kind == "workout"), ({ item }) => workoutSpan(item));
	// a workout or a train says it better: of a workout only its own part is left out, while the times of a train aren't exact
	const trips = things.filter(t => t.kind == "trip");
	const moves = movesOutside(things.filter(t => t.kind == "workout")).filter(m => !trips.some(t => t.start < m.end && t.end > m.start));
	hear(moves, ({ start, end }) => ({ start, end: end.plus({ minutes: dayMoveLate }), out: true }));
	things.splice(0, things.length, ...dayAIChats(things, date));
	things.push(...moves);
	things.sort((a, b) => a.start - b.start);
	// what began before midnight belongs to the day before, even if it ended today
	const iso = date.toISODate();
	return dayMoments(things).filter(moment => moment.start.toISODate() == iso);
}

// dayAIChats puts together the messages of each chat with Claude or ChatGPT: a chat is one
// thing, where it began, even if it was taken up again later in the day.
function dayAIChats(things, date) {
	const chats = new Map(), iso = date.toISODate();
	return things.filter(thing => {
		if (thing.kind != "ai") return true;
		if (thing.start.toISODate() != iso) return false;
		const chat = chats.get(thing.key);
		if (chat) {
			chat.items.push(thing.item);
			return false;
		}
		chats.set(thing.key, thing);
		thing.items = [thing.item];
		return true;
	});
}

// dayThing tells what an item is, and what it goes together with in the same moment.
function dayThing(item) {
	const meta = item.metadata || {}, type = String(meta.Type || "").toLowerCase();
	let kind = "other", key = "other " + item.id;
	if (item.classification == "media") {
		kind = key = "photos";
	} else if (isAIChat(item)) {
		kind = "ai";
		key = `ai ${aiChatOf(item)?.id || item.id}`;
	} else if (["message", "email", "social"].includes(item.classification)) {
		kind = key = "messages";
	} else if (item.classification == "event" && (type == "track" || meta.Track)) {
		kind = key = "music";
	} else if (item.classification == "event" && (type == "episode" || type == "movie")) {
		kind = "video";
		key = type + " " + (meta.Show || item.data_text);
	} else if (type == "workout" || (meta.From && meta.To)) {
		kind = type == "workout" ? "workout" : "trip";
		key = kind + " " + item.id;
	}
	return { kind, key, item, start: dayTime(item), end: dayEnd(item) };
}

// dayMoments divides the day where nothing happens for a while, so that what was done
// together stays together: the message, the walk and the photo taken along the way.
function dayMoments(things, gap = dayMomentGap) {
	const moments = [];
	let moment;
	for (const thing of things) {
		if (!moment || thing.start.diff(moment.end, 'minutes').minutes > gap) {
			moment = { start: thing.start, end: thing.end, things: [] };
			moments.push(moment);
		}
		moment.things.push(thing);
		if (thing.end > moment.end) moment.end = thing.end;
	}
	return moments.flatMap(m => {
		const long = m.end.diff(m.start, 'minutes').minutes > dayMomentLong;
		return long && gap > 10 ? dayMoments(m.things, gap / 2) : [m];
	});
}

// dayCards puts together the things of a moment that are of the same kind, in order of time.
function dayCards(things) {
	const cards = new Map();
	for (const thing of things) {
		const card = cards.get(thing.key);
		if (!card) {
			cards.set(thing.key, { ...thing, items: thing.items || (thing.item ? [thing.item] : []) });
			continue;
		}
		card.items.push(thing.item);
		if (thing.end > card.end) card.end = thing.end;
	}
	return [...cards.values()];
}

// dayChats divides messages by conversation, starting from the one with the latest message.
function dayChats(items) {
	const chats = new Map();
	for (const item of items) {
		const people = dayPeople(item), group = item.metadata?.Group;
		const key = group || people.map(p => p.id).sort().join();
		if (!chats.has(key)) {
			chats.set(key, { group, people, items: [] });
		}
		chats.get(key).items.push(item);
	}
	return [...chats.values()].reverse().sort((a, b) => dayTime(b.items[b.items.length - 1]) - dayTime(a.items[a.items.length - 1]));
}

const dayChatName = chat => chat.group || chat.people.map(p => p.name || p.attribute?.value).filter(Boolean).slice(0, 3).join(", ") || "Notes to self";

function dayChatPicture(chat) {
	if (chat.group) {
		const picture = dayImage("/cover?" + new URLSearchParams({ type: "group", title: chat.group }), dayIcons.group);
		picture.classList.add('avatar', 'avatar-rounded');
		return picture;
	}
	const box = document.createElement('span');
	box.innerHTML = avatar(true, chat.people[0], "avatar-rounded");
	return box.firstElementChild;
}

// dayChatLine is what a message says, in a few words.
function dayChatLine(item) {
	const attached = (item.related || []).find(r => r.label == "attachment")?.to_item;
	const type = item.data_type?.startsWith("text/") ? "" : (item.data_type || attached?.data_type || "").split("/")[0];
	return item.data_text?.split("\n")[0] || (isSticker(item) && "Sticker") || { image: "Photo", video: "Video", audio: "Voice message" }[type] || (item.latitude ? "Location" : "File");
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

// dayMost returns the names that come up the most.
function dayMost(names) {
	const count = {};
	names.filter(Boolean).forEach(n => count[n] = (count[n] || 0) + 1);
	return Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name).join(", ");
}

// dayDescribe returns the title and the smaller text of a card.
function dayDescribe(card) {
	const item = card.items[0], meta = item?.metadata || {}, n = card.items.length;
	switch (card.kind) {
	case "photos":
	case "messages":
	case "ai":
		return ["", ""]; // they can be seen
	case "music": {
		const song = daySong(item);
		return n == 1 ? [song.title, song.artist] : [dayMost(card.items.map(i => daySong(i).artist)), ""];
	}
	case "video":
		if (meta.Show) {
			const number = meta.Season !== undefined && meta.Episode !== undefined ? `${meta.Season}x${String(meta.Episode).padStart(2, "0")}` : "";
			return [meta.Show, n > 1 ? "" : number];
		}
		return [item.data_text || "", ""];
	case "trip":
		return [`${meta.From} → ${meta.To}`, [meta.Carrier, meta.Number].filter(Boolean).join(" ")];
	case "workout": {
		const hours = Math.floor(meta.Minutes / 60), minutes = meta.Minutes % 60;
		return [item.data_text || "", [
			meta.Minutes && [hours && `${hours} h`, minutes && `${minutes} min`].filter(Boolean).join(" "),
			meta.Kilometers && `${meta.Kilometers.toLocaleString('en', { maximumFractionDigits: 1 })} km`,
		].filter(Boolean).join(" · ")];
	}
	case "move":
		return [card.walk ? "Walk" : "On the move", `${card.km.toLocaleString('en', { maximumFractionDigits: card.km < 10 ? 1 : 0 })} km`];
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

const dayAITitle = card => aiChatOf(card.items[0])?.data_text || "Chat";

function dayAIIcon(card) {
	const icon = new Image();
	icon.className = 'day-ai-icon';
	icon.src = `/ds-image/${card.items[0].data_source_name}`;
	icon.alt = card.items[0].data_source_title || "";
	return icon;
}

// dayPlayed returns the covers of what was playing in the meantime, if anything was.
function dayPlayed(card) {
	if (!card.played?.length) return [];
	const covers = document.createElement('span');
	covers.className = 'day-played';
	covers.append(...[...new Set(card.played.map(({ item }) => dayCover(item)))].slice(0, 6).map(src => dayImage(src, dayIcons.music)));
	return [covers];
}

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
	case "workout":
		art.innerHTML = dayIcons[dayWorkouts.find(([words]) => words.test(card.items[0].data_text))?.[1] || "workout"];
		art.append(...dayPlayed(card));
		break;
	case "move":
		art.innerHTML = card.walk ? dayIcons.walk : dayIcons.move;
		art.append(...dayPlayed(card));
		break;
	case "messages": {
		const chats = dayChats(card.items), show = Math.min(chats.length, 3);
		art.classList.toggle('day-whatsapp', card.items.every(i => i.data_source_name == "whatsapp"));
		for (const chat of chats.slice(0, show)) {
			const last = chats.length == 1 ? 3 : chats.length == 2 ? 1 : 0;
			const row = document.createElement('span'), text = document.createElement('span');
			const name = document.createElement('span'), line = document.createElement('span');
			row.className = 'day-chat';
			text.className = 'day-text';
			name.className = 'day-name';
			name.innerText = dayChatName(chat);
			line.className = 'day-more';
			line.innerText = dayChatLine(chat.items[chat.items.length - 1]);
			text.append(name, ...(last ? [] : [line]));
			row.append(dayChatPicture(chat), text);
			art.append(row);
			// with few chats there is room for what was said
			for (const item of last ? chat.items.slice(-last) : []) {
				const bubble = document.createElement('span');
				bubble.className = item.entity?.id == 1 ? 'day-bubble day-bubble-me' : 'day-bubble';
				bubble.innerText = maxlenStr(dayChatLine(item), 120);
				art.append(bubble);
			}
		}
		break;
	}
	case "ai": {
		const head = document.createElement('span'), title = document.createElement('span');
		art.classList.add('day-ai-' + card.items[0].data_source_name);
		head.className = 'day-chat';
		title.className = 'day-ai-title';
		title.innerText = dayAITitle(card);
		head.append(dayAIIcon(card), title);
		art.append(head);
		const question = card.items.find(i => i.entity?.id == 1);
		if (question) {
			const bubble = document.createElement('span');
			bubble.className = 'day-bubble day-bubble-me';
			bubble.innerText = maxlenStr(question.data_text || "", 120);
			art.append(bubble);
		}
		const answer = card.items.find(i => i.entity?.id != 1);
		if (answer) {
			const text = document.createElement('span');
			text.className = 'day-ai-answer';
			// only what is read, without the signs of its formatting
			const page = new DOMParser().parseFromString(marked.parse((answer.data_text || "").slice(0, 600)), 'text/html');
			text.innerText = maxlenStr(page.body.textContent.replace(/\s+/g, " ").trim(), 200);
			art.append(text);
		}
		break;
	}
	default:
		art.innerHTML = dayIcons.other;
	}
	return art;
}

function dayCardElement(card) {
	const [title, detail] = dayDescribe(card);
	const el = document.createElement('button');
	el.className = `day-card day-card-${card.kind}`;
	if (card.kind == "messages" && dayChats(card.items).length == 1) {
		el.style.setProperty('--wide', .9);
	}
	el.type = "button";
	el.setAttribute('aria-expanded', 'false');
	el.setAttribute('aria-controls', 'day-detail');
	const text = document.createElement('span');
	text.className = 'day-text';
	const when = document.createElement('span'), name = document.createElement('span'), more = document.createElement('span');
	when.className = 'day-when';
	when.innerText = dayClock(card.start);
	name.className = 'day-name';
	name.innerText = title;
	more.className = 'day-more';
	more.innerText = detail || "";
	text.append(name, more);
	el.append(when, dayArt(card), ...(title ? [text] : []));
	if (card.kind == "photos") {
		el.setAttribute('aria-label', `Photos, ${dayClock(card.start)}`);
	}
	el.addEventListener('pointerenter', () => showDayMoment(card));
	el.addEventListener('focusin', () => showDayMoment(card));
	el.addEventListener('pointerleave', () => showDayMoment(null));
	if (card.kind == "photos") {
		el.style.setProperty('--wide', card.items.length >= 5 ? 2.1 : card.items.length >= 3 ? 1.7 : card.items.length == 2 ? 1.5 : 1.25);
	}
	if (card.items.length || card.played?.length) {
		el.addEventListener('click', () => openDayCard(el, card));
	} else {
		el.disabled = true; // there is nothing else to see of it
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
	} else if (card.kind == "messages") {
		detail.className = 'day-detail day-detail-chats';
		for (const chat of dayChats(card.items)) {
			const box = document.createElement('section'), title = document.createElement('h3');
			title.className = 'day-chat';
			title.append(dayChatPicture(chat), dayChatName(chat));
			box.append(title, itemMiniDisplay(chat.items, { sameDay: true }).element);
			detail.append(box);
		}
	} else if (card.kind == "ai") {
		detail.className = 'day-detail day-detail-chats';
		const box = document.createElement('section'), title = document.createElement('h3');
		title.className = 'day-chat';
		title.append(dayAIIcon(card), dayAITitle(card));
		box.append(title, itemMiniDisplay(card.items, { sameDay: true }).element);
		detail.append(box);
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
	} else if (card.kind == "move") {
		detail.className = 'day-detail day-detail-move';
		// passing on a song shows on the map where one was
		const { element } = workoutPlayedElement(card.played, at => {
			const song = at !== null && card.played.find(({ from, to }) => (from + to) / 2 == at);
			showDayMoment(song ? { start: card.start.plus({ seconds: song.from }), end: card.start.plus({ seconds: song.to }) } : null);
		});
		detail.append(workoutBox('workout', element));
	} else {
		detail.className = `day-detail day-detail-${card.kind}`;
		for (const item of card.items) {
			const shown = isWorkout(item) ? workoutElement(item) : itemMiniDisplay([item], { noMap: true }).element || itemContentElement(item, { maxLength: 1024 });
			const a = link(item);
			a.innerText = "Open";
			a.className = 'btn btn-sm mt-3';
			detail.append(...(isWorkout(item) ? [shown] : [shown, a]));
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

// dayMoves finds the movements in the steps of a path. How someone moved isn't known, but
// at a certain speed it can only be a walk. What was done during the workouts is left out.
function dayMoves(steps, workouts) {
	const pause = 8 * 60, walking = 8; // seconds, km/h
	const groups = [];
	const during = workouts.map(({ start, end }) => [start.toSeconds(), end.toSeconds()]);
	let cut = false;
	for (const step of steps) {
		if (during.some(([start, end]) => start < step.to && end > step.from)) {
			cut = true;
			continue;
		}
		const group = groups[groups.length - 1];
		if (!cut && group && step.from - group[group.length - 1].to < pause) {
			group.push(step);
		} else {
			groups.push([step]);
			cut = false;
		}
	}
	return groups.map(group => {
		const km = group.reduce((sum, step) => sum + step.km, 0);
		const far = Math.max(...group.map(step => dayDistance(group[0].point, step.point)));
		const speeds = group.map(step => step.km / Math.max(step.to - step.from, 1) * 3600).sort((a, b) => a - b);
		const start = DateTime.fromSeconds(group[0].from), end = DateTime.fromSeconds(group[group.length - 1].to);
		return { kind: "move", key: `move ${group[0].from}`, start, end, km, far, walk: speeds[Math.floor(speeds.length * .8)] < walking };
	}).filter(move => move.km >= .5 && move.far >= .3); // less than this may be the phone that is wrong
}

// loadDayPath returns the path of the day, its length and the movements it's made of.
async function loadDayPath(date) {
	const { geojson } = await daySearch({
		classification: ["location"], flat: true, strict_start_timestamp: true,
		start_timestamp: date.toISO(), end_timestamp: date.plus({ days: 1 }).toISO(),
		geojson: true, geojson_times: true, sort: "ASC", limit: -1,
	});
	const points = geojson ? JSON.parse(geojson).geometry.coordinates : [];
	// a phone that stays still seems to move a little: only steps of some length count
	const step = 0.1, still = 5 * 60, unknown = 10 * 60; // km, seconds
	if (points.length < 2) return { km: 0, movesOutside: () => [], points, path: [] };
	let km = 0, last = points[0];
	const path = [points[0]], steps = [];
	for (const point of points) {
		const before = path[path.length - 1], distance = dayDistance(before, point);
		if (distance >= step) {
			km += distance;
			path.push(point);
			// after a stop, the step began when it ended
			const from = point[2] - before[2] <= still ? before[2] : last[2];
			if (point[2] - from <= unknown) {
				steps.push({ from, to: point[2], km: distance, point });
			}
		}
		last = point;
	}
	const movesOutside = workouts => dayMoves(steps, workouts);
	return km < 1 ? { km: 0, movesOutside, points, path: [] } : { km, movesOutside, points, path };
}

// dayMap returns the map with the path of the day, or nothing if there isn't one. The route
// of a workout is more precise than what the phone knows of that time, and takes its place.
function dayMap(path, workouts) {
	const every = Math.ceil(path.length / dayMaxPoints);
	let line = path.filter((_, i) => i % every == 0 || i == path.length - 1);
	for (const { item, start, end } of workouts) {
		const route = workoutRoute(item), from = start.toSeconds(), to = end.toSeconds();
		if (route.length < 2) continue;
		line = [...line.filter(p => p[2] < from), ...route.map(([lon, lat]) => [lon, lat, from]), ...line.filter(p => p[2] > to)];
	}
	line = line.map(([lon, lat]) => [lon, lat]);
	if (line.length < 2) return null;

	const element = cloneTemplate('#map-container');
	element.classList.remove('ratio');
	$('.map-placeholder', element).innerText = "";
	tlz.map.tl_containers.set(element, () => {
		tlz.map.tl_addNavControl();
		for (const layer of ['day-moment', 'day-moment-place', 'day-path']) {
			if (tlz.map.getLayer(layer)) tlz.map.tl_removeLayer(layer);
		}
		for (const source of ['day-moment', 'day-path']) {
			if (tlz.map.getSource(source)) tlz.map.tl_removeSource(source);
		}
		tlz.map.tl_addSource('day-path', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } } });
		tlz.map.tl_addLayer({
			id: 'day-path', type: 'line', source: 'day-path', slot: 'top',
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#db2777', 'line-width': 4, 'line-emissive-strength': 1 },
		});
		// where the moment under the pointer was
		tlz.map.tl_addSource('day-moment', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
		tlz.map.tl_addLayer({
			id: 'day-moment', type: 'line', source: 'day-moment', slot: 'top',
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#7c3aed', 'line-width': 7, 'line-emissive-strength': 1 },
		});
		tlz.map.tl_addLayer({
			id: 'day-moment-place', type: 'circle', source: 'day-moment', slot: 'top', filter: ['==', ['geometry-type'], 'Point'],
			paint: { 'circle-color': '#7c3aed', 'circle-radius': 9, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3, 'circle-emissive-strength': 1 },
		});
		const bounds = new mapboxgl.LngLatBounds();
		line.forEach(point => bounds.extend(point));
		tlz.map.fitBounds(bounds, { padding: 50, maxZoom: 15, duration: 0 });
	});
	return element;
}

// showDayMoment marks on the map where something was (or nothing).
function showDayMoment(moment) {
	const source = tlz.map?.getSource('day-moment');
	if (!source || !$('#day-map')) return;
	const features = [];
	const route = moment?.kind == "workout" ? workoutRoute(moment.items[0]) : [];
	if (route.length > 1) {
		features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route } });
	} else if (moment && dayPoints.length) {
		const from = moment.start.toSeconds(), to = moment.end.toSeconds();
		const during = dayPoints.filter(p => p[2] >= from && p[2] <= to).map(([lon, lat]) => [lon, lat]);
		const closest = dayPoints.reduce((a, b) => Math.abs(b[2] - from) < Math.abs(a[2] - from) ? b : a);
		if (during.length > 1 && during.some(p => dayDistance(during[0], p) > .1)) {
			features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: during } });
		} else if (Math.abs(closest[2] - from) < 3600) {
			features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: closest.slice(0, 2) } });
		}
	}
	source.setData({ type: 'FeatureCollection', features });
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

	const path = await loadDayPath(date).catch(err => console.error("Loading the path of the day:", err));
	const moments = request == dayRequest ? await loadDay(date, path?.movesOutside) : [];
	if (request != dayRequest) return; // another day was asked for in the meantime
	dayPoints = path?.points || [];
	const map = dayMap(path?.path || [], moments.flatMap(moment => moment.things).filter(thing => thing.kind == "workout"));
	$('#day-map').replaceChildren(...(map ? [map] : []));
	$('#day-map').classList.toggle('d-none', !map);
	$('#day-km').innerText = path?.km ? `${Math.round(path.km).toLocaleString('en')} km` : "";
	$('#day-track').replaceChildren(...moments.flatMap(moment => dayCards(moment.things)).map(dayCardElement));
	$('#day-track').scrollLeft = 0;
	$('#day-track').classList.remove('day-loading');
	$('#day-track').classList.toggle('d-none', !moments.length);
	$('#day-empty').classList.toggle('d-none', moments.length > 0 || !!map);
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
	const best = ["photos", "trip", "workout", "video", "messages", "ai", "music", "other"];
	for (let year = date.year - 1; year >= oldest; year--) {
		const day = date.set({ year });
		if (day.day != date.day) continue; // 29 February
		const cards = dayCards((await loadDay(day, undefined, 1000)).flatMap(moment => moment.things));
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
		text.innerText = [...new Map(cards.map(c => [c.kind, c])).values()].slice(0, 2).map(c => (c.kind == "ai" ? dayAITitle(c) : dayDescribe(c)[0]) || { photos: "Photos", messages: "Messages" }[c.kind]).filter(Boolean).join(", ");
		el.append(dayArt(cards[0]), title, text);
		$('#past-years').append(el);
		$('#past-years-section').classList.remove('d-none');
	}
}
