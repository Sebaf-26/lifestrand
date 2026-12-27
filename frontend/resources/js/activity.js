// The "Activity" panel in the top bar: what is being done right now, in plain words.

const activity = new Map(); // job ID -> what is known about the job, plus how fast it goes
const activityRunning = ["queued", "started", "paused", "interrupted"];

const activityKinds = {
	import: "Import",
	thumbnails: "Creating previews",
	embeddings: "Preparing search by meaning",
	handoff: "Preparing the package",
};

const activitySources = {
	geojson: "Dawarich", airtrail: "AirTrail", traintrail: "TrainTrail", immich: "Immich", whatsapp: "WhatsApp", tracearr: "Tracearr", apple_health: "Apple Health", claude: "Claude", chatgpt: "ChatGPT", proxmox: "Proxmox", claude_code: "Claude Code", github_activity: "GitHub",
	personal_folder: "a folder of yours",
};

// renderJobInNav takes note of a new status of a job. What comes from the log
// doesn't have everything, so the first time the rest has to be asked for.
function renderJobInNav(job) {
	const known = activity.get(job.id);
	updateActivity(job);
	if (!known && job.type == "import" && !job.config) {
		loadActivity(job.repo_id, { job_ids: [job.id] });
	}
}

function renderUnfinishedJobsInNav(repo) {
	return loadActivity(repo.instance_id, { most_recent: 100 });
}

async function loadActivity(repoID, params) {
	let jobs;
	try {
		jobs = await app.Jobs({ repo_id: repoID, ...params });
	} catch (err) {
		// the server also returns an error if there are no jobs yet
		console.debug("No recent jobs:", repoID, err);
		return;
	}
	for (const job of jobs) {
		// jobs that were done before this page was opened are not news
		if (activityRunning.includes(job.state) || activity.has(job.id)) {
			updateActivity(job);
			jobProgressUpdate(job);
		}
	}
}

function updateActivity(job) {
	const entry = activity.get(job.id) || {};
	if (job.state && job.state != entry.state) {
		delete entry.since; // the speed is only measured while it runs
		delete entry.message;
	}
	Object.assign(entry, job);
	if (entry.state == "started" && entry.progress > 0 && !entry.since) {
		entry.since = { time: Date.now(), progress: entry.progress };
	}
	activity.set(job.id, entry);
	renderActivity();
}

let activityTimer;
function renderActivity() {
	// many updates can come every second
	activityTimer ||= setTimeout(() => {
		activityTimer = null;
		renderActivityNow();
	}, 300);
}

function renderActivityNow() {
	const order = ["started", "paused", "interrupted", "queued", "failed", "succeeded", "aborted"];
	const jobs = [...activity.values()].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.id - a.id);

	$('#activity-dot').classList.toggle('d-none', !jobs.some(job => job.state == "started"));

	for (const list of $$('.recent-jobs-list')) {
		// the rows are updated in place, so that a button doesn't go away while it's being pressed
		for (const job of jobs) {
			let row = $(`.activity-row[data-job-id="${job.id}"]`, list);
			if (!row) {
				row = cloneTemplate('#tpl-activity');
				row.dataset.jobId = job.id;
			}
			fillActivityRow(row, job);
			list.append(row);
		}
		$('.activity-empty', list).classList.toggle('d-none', jobs.length > 0);
	}
}

function activitySource(job) {
	if (job.type != "import" || !job.config) {
		return null;
	}
	try {
		const config = typeof job.config == "string" ? JSON.parse(job.config) : job.config;
		return config.plan?.files?.[0]?.data_source_name;
	} catch {
		return null;
	}
}

function fillActivityRow(row, job) {
	const source = activitySource(job);
	const known = job.total > 0;
	const number = n => (n || 0).toLocaleString('en');
	const done = known ? `${number(job.progress)} of ${number(job.total)}` : job.progress ? `${number(job.progress)} items` : "";

	let title = activityKinds[job.type] || job.type;
	if (source) {
		title += source == "personal_folder" ? " of " : " from ";
		title += activitySources[source] || tlz.openRepos?.[0]?.dataSources?.[source]?.title || source;
	}

	let text = "", bar = "";
	switch (job.state) {
	case "queued":
		text = "Waiting";
		break;
	case "started":
		bar = "bg-primary";
		if (known) {
			text = [`${Math.floor((job.progress || 0) / job.total * 100)}%`, done, activityTimeLeft(job)].filter(Boolean).join(" · ");
		} else {
			text = done || (job.type == "import" ? "Counting the items…" : "Starting…");
		}
		break;
	case "paused":
		bar = "bg-secondary";
		text = done ? `Paused · ${done}` : "Paused";
		break;
	case "interrupted":
		bar = "bg-orange";
		text = done ? `Stopped · ${done}` : "Stopped";
		break;
	case "failed":
		bar = "bg-red";
		text = job.message ? `Failed: ${job.message}` : "Failed";
		break;
	case "aborted":
		text = "Canceled";
		break;
	case "succeeded":
		text = done && !known ? `Done · ${done}` : known ? `Done · ${number(job.total)} items` : "Done";
		break;
	}

	$('.activity-title', row).href = `/jobs/${job.repo_id}/${job.id}`;
	const icon = $('.activity-icon', row);
	icon.classList.toggle('d-none', !source);
	$('.activity-icon-generic', row).classList.toggle('d-none', !!source);
	if (source) {
		icon.style.backgroundImage = `url('/ds-image/${source}')`;
	}
	$('.activity-title', row).innerText = title;
	$('.activity-text', row).innerText = text;
	$('.activity-text', row).classList.toggle('text-red', job.state == "failed");

	const progress = $('.progress', row), fill = $('.progress-bar', row);
	const counting = job.state == "started" && !known;
	progress.classList.toggle('d-none', !bar || (!known && !counting));
	fill.className = `progress-bar ${bar}`;
	fill.classList.toggle('progress-bar-indeterminate', counting);
	fill.style.width = known ? `${(job.progress || 0) / job.total * 100}%` : "";

	const show = (action, on) => $(`[data-activity="${action}"]`, row).classList.toggle('d-none', !on);
	show("pause", job.state == "started");
	show("resume", ["paused", "interrupted"].includes(job.state));
	show("retry", job.state == "failed");
	show("cancel", ["queued", "started", "paused", "interrupted"].includes(job.state));
}

function activityTimeLeft(job) {
	const minSeconds = 10;
	const seconds = job.since ? (Date.now() - job.since.time) / 1000 : 0;
	const speed = seconds >= minSeconds ? (job.progress - job.since.progress) / seconds : 0;
	if (speed <= 0) {
		return "";
	}
	const minutes = Math.ceil((job.total - job.progress) / speed / 60);
	if (minutes < 60) {
		return minutes <= 1 ? "one minute left" : `${minutes} minutes left`;
	}
	const hours = Math.round(minutes / 60);
	return hours == 1 ? "about an hour left" : `about ${hours.toLocaleString('en')} hours left`;
}

on('click', '[data-activity]', async event => {
	const button = event.target.closest('[data-activity]');
	const id = Number(button.closest('.activity-row').dataset.jobId);
	const repoID = activity.get(id).repo_id;
	button.disabled = true;
	try {
		switch (button.dataset.activity) {
		case "pause":
			await app.PauseJob(repoID, id);
			break;
		case "resume":
			if (activity.get(id).state == "paused") {
				await app.UnpauseJob(repoID, id);
				break;
			}
			// falls through: an interrupted job is not loaded, so it has to be started
		case "retry":
			await app.StartJob(repoID, id, false);
			break;
		case "cancel":
			await app.CancelJobs(repoID, [id]);
			break;
		}
	} catch {
		notify({ type: "danger", title: "That didn't work" });
	}
	button.disabled = false;
	await loadActivity(repoID, { job_ids: [id] });
});

on('show.bs.dropdown', '#jobs-link', () => {
	if (tlz.openRepos.length) {
		renderUnfinishedJobsInNav(tlz.openRepos[0]);
	}
});
