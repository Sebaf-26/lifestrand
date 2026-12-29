// The page with the connected apps, and the other ways to add data.

let integrationsPoll; // the timer for refreshing the page while it is open
let integrationUploading = ""; // the app whose export is being uploaded

const integrationInfo = {
	dawarich: { title: "Dawarich", icon: "geojson", url: "http://IP:3000" },
	airtrail: { title: "AirTrail", icon: "airtrail", url: "http://IP:8099" },
	traintrail: { title: "TrainTrail", icon: "traintrail", url: "http://IP:8089" },
	whatsapp: { title: "WhatsApp", icon: "whatsapp", url: "http://IP:2785", option: "Groups too, up to 60 people" },
	tracearr: { title: "Tracearr", icon: "tracearr", url: "http://IP:3456", option: "Music too" },
	immich: { title: "Immich", icon: "immich" },
	proxmox: { title: "Proxmox", icon: "proxmox", url: "https://IP:8006", guide: true },
	github: { title: "GitHub", icon: "github", url: "https://github.com", guide: true },
	claude_code: { title: "Claude Code", icon: "claude", what: "Notes on the work done on your servers", guide: true },
	apple_health: { title: "Apple Health", icon: "apple_health", upload: ".zip,.xml", what: "Workouts, from the export of the Health app" },
	claude: { title: "Claude", icon: "claude", upload: ".zip,.json", what: "Your chats, from Settings → Privacy → Export data" },
	chatgpt: { title: "ChatGPT", icon: "chatgpt", upload: ".zip,.json", what: "Your chats, from Settings → Data controls → Export data" },
};

tlz.pageControllers["/pages/integrations.html"] = {
	async render() {
		await refreshIntegrations();
		const setup = new URLSearchParams(window.location.search).get('setup');
		if (integrationInfo[setup]?.guide) {
			history.replaceState(null, null, window.location.pathname); // not again when going back
			$(`.integration-guide[data-name="${setup}"]`)?.click();
		}
	},
	unload() {
		clearTimeout(integrationsPoll);
		integrationsPoll = null;
	}
};

async function refreshIntegrations() {
	clearTimeout(integrationsPoll);
	if ($('#modal-integration.show, #modal-guide.show')) {
		// a request would take the focus away from what is being written
		integrationsPoll = setTimeout(refreshIntegrations, 3000);
		return;
	}
	let result, jobs = [];
	try {
		result = await app.Integrations();
	} catch {
		result = null;
	}
	const ids = (result?.status?.fonti || []).map(f => f.ultimo?.lavoro).filter(Boolean);
	if (ids.length) {
		try {
			jobs = await app.Jobs({ repo_id: tlz.openRepos[0].instance_id, job_ids: ids });
		} catch {
			// a job may be gone, for example if the archive is new
		}
	}
	if (!$('#integrations-list')) {
		return; // the page was changed in the meantime
	}

	const status = result?.status;
	$('#integrations-sync-all').classList.toggle('d-none', !status?.fonti.some(f => f.attiva));
	$('#integrations-list').classList.toggle('d-none', !status);
	$('#integrations-message').innerText = status ? ""
		: result ? "The sync service is not configured." : "The sync service is not responding.";
	if (status) {
		$('#integrations-next').innerText = `Next automatic sync: ${integrationTime(status.prossimo)}`;
		$('#integrations-sync-all').disabled = status.occupato;
		$('#integrations-list').replaceChildren(...status.fonti.map(f => integrationCard(f, status, jobs)));
	}

	const working = status?.occupato || jobs?.some(integrationJobActive);
	integrationsPoll = setTimeout(refreshIntegrations, working ? 3000 : 20000);
}

function integrationJobActive(job) {
	return ["queued", "started", "paused", "interrupted"].includes(job.state);
}

function integrationTime(iso) {
	return luxon.DateTime.fromISO(iso).setLocale('en-GB').toLocaleString({ weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

function integrationCard(source, status, jobs) {
	const info = integrationInfo[source.nome] || { title: source.nome, icon: source.nome };
	const card = cloneTemplate('#tpl-integration');
	const job = jobs?.find(j => j.id == source.ultimo?.lavoro);
	const last = source.ultimo;

	let badge = ["On", "bg-green-lt"], text = "Not synced yet";
	if (!source.attiva) {
		badge = ["Off", "bg-secondary-lt"];
		text = info.what ? info.what : !info.url ? "The photos stay where they are" : source.chiave ? "Connected, but off" : "To be configured";
	} else if (status.corrente == source.nome) {
		badge = ["Working", "bg-blue-lt"];
		text = info.what ? "Reading the export…" : "Downloading what's new…";
	} else if (job && integrationJobActive(job)) {
		badge = ["Working", "bg-blue-lt"];
		text = job.state == "started" && job.progress
			? `Importing: ${job.progress.toLocaleString('en')}${job.total ? ` of ${job.total.toLocaleString('en')}` : ""}`
			: "Import waiting";
	} else if (last && (!last.bene || (job && job.state != "succeeded"))) {
		badge = ["Error", "bg-red-lt"];
		text = last.bene ? "The import failed. It will be repeated." : last.testo;
	} else if (last) {
		text = job ? "Up to date" : last.testo;
		if (job && last.testo.match(/^\d/)) {
			text = last.testo.replace(/^\d+/, n => Number(n).toLocaleString('en'));
		}
	}

	if (integrationUploading == source.nome) {
		badge = ["Working", "bg-blue-lt"];
		text = "Uploading…";
	}
	const upload = $('.integration-upload', card);
	upload.classList.toggle('d-none', !info.upload);
	upload.classList.toggle('disabled', status.occupato || !!integrationUploading);
	$('input', upload).disabled = status.occupato || !!integrationUploading;
	$('input', upload).accept = info.upload || "";
	$('input', upload).dataset.name = source.nome;

	$('.avatar', card).style.backgroundImage = `url('/ds-image/${info.icon}')`;
	$('.integration-name', card).innerText = info.title;
	$('.integration-badge', card).innerText = badge[0];
	$('.integration-badge', card).classList.add(badge[1]);
	$('.integration-text', card).innerText = text.charAt(0).toUpperCase() + text.slice(1);
	$('.integration-when', card).innerText = source.attiva && last ? integrationTime(last.quando) : "";
	const button = $('.integration-sync', card);
	button.dataset.name = source.nome;
	button.disabled = status.occupato;
	button.classList.toggle('d-none', !source.attiva || !!info.what);

	const configure = $('.integration-configure', card);
	configure.dataset.name = source.nome;
	configure.dataset.url = source.url || "";
	configure.dataset.hasKey = source.chiave ? "1" : "";
	configure.dataset.option = source.scelta ? "1" : "";
	configure.classList.toggle('d-none', !info.url || !!info.guide);
	const guide = $('.integration-guide', card);
	guide.dataset.name = source.nome;
	guide.dataset.url = source.url || "";
	guide.innerText = source.attiva ? "Set up again" : "Set up";
	guide.classList.toggle('d-none', !info.guide);
	const toggle = $('.integration-toggle', card);
	toggle.dataset.name = source.nome;
	toggle.dataset.enable = source.attiva ? "" : "1";
	toggle.innerText = source.attiva ? "Turn off" : "Turn on";
	toggle.classList.toggle('d-none', !!info.what || (!source.attiva && !!info.url));
	return card;
}

async function startIntegrationSync(name) {
	try {
		const result = await app.IntegrationsSync(name);
		if (!result.started) {
			notify({ type: "info", title: "A sync is already in progress" });
		}
	} catch {
		notify({ type: "danger", title: "The sync didn't start" });
	}
	await refreshIntegrations();
}

on('click', '.integration-sync', event => startIntegrationSync(event.target.closest('.integration-sync').dataset.name));
on('click', '#integrations-sync-all', () => startIntegrationSync(""));

on('change', '.integration-upload input', async event => {
	const file = event.target.files[0];
	if (!file) return;
	integrationUploading = event.target.dataset.name;
	const upload = app.IntegrationsUpload(event.target.dataset.name, file);
	refreshIntegrations();
	try {
		const result = await upload;
		if (!result.started) {
			notify({ type: "info", title: "A sync is already in progress" });
		}
	} catch {
		notify({ type: "danger", title: "The file was not uploaded" });
	}
	integrationUploading = "";
	await refreshIntegrations();
});

on('click', '.integration-toggle', async event => {
	const { name, enable } = event.target.closest('.integration-toggle').dataset;
	try {
		await app.IntegrationsConfig({ name, enabled: !!enable });
	} catch {
		notify({ type: "danger", title: "The change was not saved" });
	}
	await refreshIntegrations();
});

on('click', '.integration-configure', event => {
	const { name, url, hasKey, option } = event.target.closest('.integration-configure').dataset;
	$('#integration-form').dataset.name = name;
	$('#integration-form-title').innerText = integrationInfo[name].title;
	$('#integration-url').value = url;
	$('#integration-url').placeholder = integrationInfo[name].url;
	$('#integration-key').value = "";
	$('#integration-key').placeholder = hasKey ? "Already saved" : "";
	$('#integration-option-row').classList.toggle('d-none', !integrationInfo[name].option);
	$('#integration-option-label').innerText = integrationInfo[name].option || "";
	$('#integration-option').checked = !!option;
	$('#integration-error').innerText = "";
});

on('submit', '#integration-form', async event => {
	event.preventDefault();
	$('#integration-error').innerText = "";
	let result;
	try {
		result = await app.IntegrationsConfig({
			name: $('#integration-form').dataset.name,
			enabled: true,
			url: $('#integration-url').value,
			key: $('#integration-key').value,
			option: $('#integration-option').checked,
		});
	} catch {
		result = { reason: "The sync service is not responding" };
	}
	if (!result.saved) {
		$('#integration-error').innerText = result.reason;
		return;
	}
	$('#integration-key').value = "";
	$('#modal-integration').addEventListener('hidden.bs.modal', refreshIntegrations, { once: true });
	$('#modal-integration [data-bs-dismiss]').click();
});

// The step-by-step setup, for the apps where something has to be done elsewhere too.

const proxmoxCommand = [
	"pveum user add lifestrand@pve 2>/dev/null",
	"pveum acl modify / --users lifestrand@pve --roles PVEAuditor",
	"pveum user token delete lifestrand@pve app 2>/dev/null",
	"pveum user token add lifestrand@pve app --privsep 0",
].join("; ");

const integrationGuides = {
	proxmox: [
		{
			title: "Where is Proxmox?",
			html: `<label class="form-label" for="guide-url">Copy the address from the browser</label>
				<input type="text" id="guide-url" class="form-control" inputmode="url" placeholder="https://IP:8006">`,
			start: guide => $('#guide-url').value = guide.url || "",
			next: guide => {
				guide.url = $('#guide-url').value.trim();
				return guide.url ? "" : "Enter the address";
			},
		},
		{
			title: "Create a key that can only read",
			html: `<ol class="ps-3 mb-3">
					<li>In Proxmox, click one of your nodes on the left</li>
					<li>Open <strong>Shell</strong></li>
					<li>Paste this and press Enter</li>
				</ol>
				<div class="guide-command"></div>`,
			start: () => showGuideCommand(proxmoxCommand),
			next: () => "",
		},
		{
			title: "Paste the key",
			html: `<p>Proxmox answered with a table. Copy the code next to <strong>value</strong>:</p>
				<pre class="guide-sample" aria-hidden="true">│ full-tokenid │ lifestrand@pve!app │
│ <mark>value</mark>        │ <mark>xxxxxxxx-xxxx-xxxx…</mark> │</pre>
				<label class="form-label" for="guide-key">Key</label>
				<input type="password" id="guide-key" class="form-control" autocomplete="new-password">`,
			button: "Connect",
			async next(guide) {
				const key = $('#guide-key').value.trim();
				if (!key) return "Paste the key";
				const result = await app.IntegrationsConfig({ name: "proxmox", enabled: true, url: guide.url, key });
				if (!result.saved) return result.reason;
				app.IntegrationsSync("proxmox").catch(() => {}); // otherwise it's done within an hour
				return "";
			},
		},
	],
	github: [
		{
			title: "Create a key that can only read",
			html: `<ol class="ps-3 mb-0">
					<li><a href="https://github.com/settings/personal-access-tokens/new?name=Lifestrand&expires_in=none&contents=read" target="_blank" rel="noopener">Open this page on GitHub</a>, the rest is already filled in</li>
					<li>In <strong>Repository access</strong> choose <strong>All repositories</strong>, or only the ones you want here</li>
					<li>Press <strong>Generate token</strong>, twice</li>
					<li>Copy the key</li>
				</ol>`,
			next: () => "",
		},
		{
			title: "Paste the key",
			html: `<label class="form-label" for="guide-key">Key</label>
				<input type="password" id="guide-key" class="form-control" autocomplete="new-password" placeholder="github_pat_…">`,
			button: "Connect",
			async next() {
				const key = $('#guide-key').value.trim();
				if (!key) return "Paste the key";
				const result = await app.IntegrationsConfig({ name: "github", enabled: true, key });
				if (!result.saved) return result.reason;
				app.IntegrationsSync("github").catch(() => {}); // otherwise it's done within an hour
				return "";
			},
		},
	],
	claude_code: [
		{
			title: "Is there something to leave out?",
			html: `<label class="form-label" for="guide-words">Words separated by commas, for example a client or a project</label>
				<input type="text" id="guide-words" class="form-control" autocomplete="off">`,
			start: guide => $('#guide-words').value = guide.words || "",
			next: guide => {
				guide.words = $('#guide-words').value.trim();
				return "";
			},
		},
		{
			title: "Turn it on from your Mac",
			html: `<ol class="ps-3 mb-3">
					<li>Open <strong>Terminal</strong> on the Mac where you use Claude Code</li>
					<li>Paste this and press Enter</li>
					<li>If macOS asks about the local network, choose <strong>Allow</strong></li>
				</ol>
				<div class="guide-command"></div>
				<div class="text-secondary mt-3" role="status"><span class="spinner-border spinner-border-sm me-2"></span>Waiting for the first notes…</div>`,
			button: "",
			async start(guide) {
				const origin = window.location.origin, file = '"$TMPDIR/lifestrand-notes.py"';
				const step = guide.step;
				if (guide.key === undefined) {
					guide.key = (await app.NotesKey()).key; // it can only send these notes
				}
				if (guide != currentGuide || guide.step != step) return;
				const words = guide.words || guide.key ? ` '${(guide.words || "").replaceAll("'", `'\\''`)}'` : "";
				showGuideCommand(`curl -fsS ${origin}/resources/mac/lifestrand-notes.py -o ${file} && python3 ${file} install ${origin}${words}${guide.key ? " " + guide.key : ""}`);
				const before = await guideLastTime("claude_code");
				const wait = async () => {
					if (!$('#modal-guide.show') || guide != currentGuide || guide.step != step) return;
					const now = await guideLastTime("claude_code");
					if (now?.quando && now.quando != before?.quando) {
						return showGuideStep(guide, step + 1);
					}
					setTimeout(wait, 2000);
				};
				setTimeout(wait, 2000);
			},
		},
	],
};

let currentGuide;

async function guideLastTime(name) {
	try {
		return (await app.Integrations()).status.fonti.find(f => f.nome == name)?.ultimo;
	} catch {
		return null;
	}
}

function showGuideCommand(command) {
	const code = document.createElement('code');
	code.innerText = command;
	const button = document.createElement('button');
	button.type = "button";
	button.className = "btn btn-sm guide-copy";
	button.innerText = "Copy";
	$('#modal-guide .guide-command').replaceChildren(code, button);
}

function showGuideStep(guide, step) {
	const steps = integrationGuides[guide.name], done = step == steps.length;
	guide.step = step;
	$('#guide-app').innerText = integrationInfo[guide.name].title;
	$('#guide-progress').innerText = done ? "" : `Step ${step + 1} of ${steps.length}`;
	$('#guide-bar').style.width = `${step / steps.length * 100}%`;
	$('#guide-step-title').innerText = done ? "Connected" : steps[step].title;
	$('#guide-body').innerHTML = done ? "" : steps[step].html; // only what is written above
	$('#guide-error').innerText = "";
	$('#guide-back').classList.toggle('d-none', step == 0 || done);
	$('#guide-next').classList.toggle('d-none', done || steps[step].button === "");
	$('#guide-next').innerText = steps[step]?.button || "Next";
	$('#guide-done').classList.toggle('d-none', !done);
	if (!done) steps[step].start?.(guide);
	$('#guide-body input')?.focus();
}

on('click', '.integration-guide', event => {
	const { name, url } = event.target.closest('.integration-guide').dataset;
	currentGuide = { name, url };
	showGuideStep(currentGuide, 0);
});

on('click', '#guide-back', () => showGuideStep(currentGuide, currentGuide.step - 1));

on('submit', '#guide-form', async event => {
	event.preventDefault();
	const guide = currentGuide, { step } = guide, button = $('#guide-next');
	if (button.disabled || step >= integrationGuides[guide.name].length || integrationGuides[guide.name][step].button === "") return;
	$('#guide-error').innerText = "";
	button.disabled = true;
	let problem;
	try {
		problem = await integrationGuides[guide.name][step].next(guide);
	} catch {
		problem = "The sync service is not responding";
	}
	button.disabled = false;
	if (guide != currentGuide || guide.step != step) return; // closed or gone back in the meantime
	if (problem) {
		$('#guide-error').innerText = problem;
		return;
	}
	showGuideStep(guide, step + 1);
});

on('click', '.guide-copy', async event => {
	const code = $('.guide-command code');
	try {
		await navigator.clipboard.writeText(code.innerText);
	} catch {
		// without HTTPS the browser only allows the old way
		const range = document.createRange();
		range.selectNodeContents(code);
		getSelection().removeAllRanges();
		getSelection().addRange(range);
		if (!document.execCommand('copy')) return;
		getSelection().removeAllRanges();
	}
	event.target.innerText = "Copied";
	setTimeout(() => event.target.innerText = "Copy", 2000);
});

on('click', '#guide-done', () => {
	$('#modal-guide').addEventListener('hidden.bs.modal', () => navigateSPA(currentGuide.name == "github" ? "/github" : "/homelab"), { once: true });
	$('#modal-guide [data-bs-dismiss]').click();
});
