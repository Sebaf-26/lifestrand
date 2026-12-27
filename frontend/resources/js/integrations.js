// The page with the connected apps, and the other ways to add data.

let integrationsPoll; // the timer for refreshing the page while it is open

const integrationInfo = {
	dawarich: { title: "Dawarich", icon: "geojson", url: "http://IP:3000" },
	airtrail: { title: "AirTrail", icon: "airtrail", url: "http://IP:8099" },
	traintrail: { title: "TrainTrail", icon: "traintrail", url: "http://IP:8089" },
	whatsapp: { title: "WhatsApp", icon: "whatsapp", url: "http://IP:2785", option: "Anche i gruppi, fino a 60 persone" },
	tracearr: { title: "Tracearr", icon: "tracearr", url: "http://IP:3456", option: "Anche la musica" },
	immich: { title: "Immich", icon: "immich" },
};

tlz.pageControllers["/pages/integrations.html"] = {
	async render() {
		await refreshIntegrations();
	},
	unload() {
		clearTimeout(integrationsPoll);
		integrationsPoll = null;
	}
};

async function refreshIntegrations() {
	clearTimeout(integrationsPoll);
	if ($('#modal-integration.show')) {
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
		: result ? "Il servizio di sincronizzazione non è configurato." : "Il servizio di sincronizzazione non risponde.";
	if (status) {
		$('#integrations-next').innerText = `Prossima sincronizzazione automatica: ${integrationTime(status.prossimo)}`;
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
	return luxon.DateTime.fromISO(iso).setLocale('it').toLocaleString({ weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

function integrationCard(source, status, jobs) {
	const info = integrationInfo[source.nome] || { title: source.nome, icon: source.nome };
	const card = cloneTemplate('#tpl-integration');
	const job = jobs?.find(j => j.id == source.ultimo?.lavoro);
	const last = source.ultimo;

	let badge = ["Attiva", "bg-green-lt"], text = "Non ancora sincronizzata";
	if (!source.attiva) {
		badge = ["Spenta", "bg-secondary-lt"];
		text = !info.url ? "Le foto restano dove sono" : source.chiave ? "Collegata, ma spenta" : "Da configurare";
	} else if (status.corrente == source.nome) {
		badge = ["In corso", "bg-blue-lt"];
		text = "Sto scaricando le novità…";
	} else if (job && integrationJobActive(job)) {
		badge = ["In corso", "bg-blue-lt"];
		text = job.state == "started" && job.progress
			? `Importazione: ${job.progress.toLocaleString('it')}${job.total ? ` di ${job.total.toLocaleString('it')}` : ""}`
			: "Importazione in attesa";
	} else if (last && (!last.bene || (job && job.state != "succeeded"))) {
		badge = ["Errore", "bg-red-lt"];
		text = last.bene ? "L'importazione non è riuscita. Verrà rifatta." : last.testo;
	} else if (last) {
		text = job ? "Aggiornata" : last.testo;
		if (job && last.testo.match(/^\d/)) {
			text = last.testo.replace(/^\d+/, n => Number(n).toLocaleString('it'));
		}
	}

	$('.avatar', card).style.backgroundImage = `url('/ds-image/${info.icon}')`;
	$('.integration-name', card).innerText = info.title;
	$('.integration-badge', card).innerText = badge[0];
	$('.integration-badge', card).classList.add(badge[1]);
	$('.integration-text', card).innerText = text.charAt(0).toUpperCase() + text.slice(1);
	$('.integration-when', card).innerText = source.attiva && last ? integrationTime(last.quando) : "";
	const button = $('.integration-sync', card);
	button.dataset.name = source.nome;
	button.disabled = status.occupato;
	button.classList.toggle('d-none', !source.attiva);

	const configure = $('.integration-configure', card);
	configure.dataset.name = source.nome;
	configure.dataset.url = source.url || "";
	configure.dataset.hasKey = source.chiave ? "1" : "";
	configure.dataset.option = source.scelta ? "1" : "";
	configure.classList.toggle('d-none', !info.url);
	const toggle = $('.integration-toggle', card);
	toggle.dataset.name = source.nome;
	toggle.dataset.enable = source.attiva ? "" : "1";
	toggle.innerText = source.attiva ? "Spegni" : "Accendi";
	toggle.classList.toggle('d-none', !source.attiva && !!info.url);
	return card;
}

async function startIntegrationSync(name) {
	try {
		const result = await app.IntegrationsSync(name);
		if (!result.started) {
			notify({ type: "info", title: "Una sincronizzazione è già in corso" });
		}
	} catch {
		notify({ type: "danger", title: "La sincronizzazione non è partita" });
	}
	await refreshIntegrations();
}

on('click', '.integration-sync', event => startIntegrationSync(event.target.closest('.integration-sync').dataset.name));
on('click', '#integrations-sync-all', () => startIntegrationSync(""));

on('click', '.integration-toggle', async event => {
	const { name, enable } = event.target.closest('.integration-toggle').dataset;
	try {
		await app.IntegrationsConfig({ name, enabled: !!enable });
	} catch {
		notify({ type: "danger", title: "Modifica non salvata" });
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
	$('#integration-key').placeholder = hasKey ? "Già salvata" : "";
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
		result = { reason: "Il servizio di sincronizzazione non risponde" };
	}
	if (!result.saved) {
		$('#integration-error').innerText = result.reason;
		return;
	}
	$('#integration-key').value = "";
	$('#modal-integration').addEventListener('hidden.bs.modal', refreshIntegrations, { once: true });
	$('#modal-integration [data-bs-dismiss]').click();
});
