// The page for uploading files, and choosing which parts of them to import.

const uploadPieceSize = 8 * 1024 * 1024; // small enough for the proxies in front of the server

// this is kept when going to other pages, where the upload continues
const uploads = {
	files: [],      // what the server has: { name, size, got }
	queue: [],      // the files still to be sent
	sending: false,
	parts: []
};

tlz.pageControllers["/pages/upload.html"] = {
	async render() {
		await refreshUploads();
		if (!uploads.sending) {
			showUploadChoice(); // it can take a while, so the page is shown in the meantime
		}
	}
};

window.addEventListener('beforeunload', event => {
	if (uploads.sending) {
		event.preventDefault();
	}
});

async function refreshUploads() {
	uploads.files = await app.Uploads();
	renderUploads();
}

function renderUploads() {
	if (!$('#upload-files')) {
		return; // on another page
	}
	$('#upload-files').classList.toggle('d-none', !uploads.files.length);
	$('#upload-delete').classList.toggle('d-none', uploads.sending);
	$('#upload-total').innerText = humanizeBytes(uploads.files.reduce((sum, file) => sum + file.got, 0));
	$('#upload-files .list-group').replaceChildren(...uploads.files.map(file => {
		const row = cloneTemplate('#tpl-upload-file');
		const percent = Math.floor(file.got / file.size * 100);
		const complete = file.got >= file.size;
		const waiting = uploads.queue.some(f => f.name == file.name && f.size == file.size);
		$('.upload-name', row).innerText = file.name;
		$('.upload-size', row).innerText = complete ? humanizeBytes(file.size)
			: waiting ? `${percent}% of ${humanizeBytes(file.size)}` : "Choose it again to continue";
		$('.progress', row).classList.toggle('d-none', complete);
		$('.progress-bar', row).style.width = `${percent}%`;
		$('.progress-bar', row).setAttribute('aria-valuenow', percent);
		return row;
	}));
}

async function addUploads(files) {
	files = [...files];
	const empty = files.filter(file => !file.size);
	if ($('#upload-error')) {
		$('#upload-error').innerText = empty.length ? `Not downloaded completely: ${empty.map(f => f.name).join(", ")}` : "";
	}
	for (const file of files) {
		if (!file.size || uploads.queue.some(f => f.name == file.name && f.size == file.size)) {
			continue;
		}
		uploads.queue.push(file);
		if (!uploads.files.some(f => f.name == file.name && f.size == file.size)) {
			uploads.files.push({ name: file.name, size: file.size, got: 0 });
		}
	}
	renderUploads();
	if (uploads.sending || !uploads.queue.length) {
		return;
	}

	uploads.sending = true;
	$('#upload-choice')?.classList.add('d-none');
	if ($('#upload-status')) {
		$('#upload-status').innerText = "";
	}
	renderUploads();
	let failed;
	while (uploads.queue.length && !failed) {
		try {
			await sendUpload(uploads.queue[0]);
			uploads.queue.shift();
		} catch (e) {
			console.error("uploading file:", e);
			failed = e;
		}
	}
	uploads.queue = [];
	uploads.sending = false;
	try {
		await refreshUploads();
	} catch {
		renderUploads();
	}
	if (failed) {
		if ($('#upload-error')) {
			$('#upload-error').innerText = failed.message || "The upload was interrupted. Choose the files again to continue.";
		}
		return;
	}
	await showUploadChoice();
}

async function sendUpload(file) {
	const status = uploads.files.find(f => f.name == file.name && f.size == file.size);
	const maxFailures = 8;
	let failures = 0;
	while (status.got < file.size) {
		try {
			const { got } = await app.Upload(file, status.got, file.slice(status.got, status.got + uploadPieceSize));
			status.got = got;
			failures = 0;
			renderUploads();
		} catch (e) {
			if (e.refused || ++failures >= maxFailures) {
				throw e;
			}
			// the connection may come back, and what arrived in the meantime is not sent again
			await new Promise(resolve => setTimeout(resolve, Math.min(30, 2 ** failures) * 1000));
			const known = await app.Uploads().catch(() => []);
			status.got = known.find(f => f.name == file.name && f.size == file.size)?.got ?? status.got;
		}
	}
}

async function showUploadChoice() {
	if (!$('#upload-choice') || !uploads.files.some(f => f.got >= f.size)) {
		return;
	}
	$('#upload-status').innerText = "Looking inside the files…";
	let contents, integrations;
	try {
		[contents, integrations] = await Promise.all([app.PlanUploads(), app.Integrations().catch(() => null)]);
	} catch (e) {
		if ($('#upload-status')) {
			$('#upload-status').innerText = "";
			$('#upload-error').innerText = e?.error?.message || "The files could not be read.";
		}
		return;
	}
	if (!$('#upload-choice') || uploads.sending) {
		return;
	}

	uploads.parts = contents.parts;
	const immich = integrations?.status?.fonti?.some(f => f.nome == "immich" && f.attiva);
	$('#upload-status').innerText = contents.parts.length ? "" : "There is nothing to import in these files.";
	$('#upload-parts').replaceChildren(...contents.parts.map((part, i) => {
		const row = cloneTemplate('#tpl-upload-part');
		$('.upload-part-check', row).dataset.index = i;
		$('.avatar', row).style.backgroundImage = `url('/ds-image/${part.data_source}')`;
		$('.upload-part-name', row).innerText = part.label;
		$('.upload-part-size', row).innerText = part.count
			? `${part.count.toLocaleString('en')} ${part.count == 1 ? "file" : "files"}, ${humanizeBytes(part.bytes)}` : "";
		if (part.label == "Google Photos" && immich) {
			$('.upload-part-note', row).innerText = "Immich is connected: photos you have there would appear twice";
		}
		$('.upload-part-promotions', row).classList.toggle('d-none', part.data_source != "email");
		return row;
	}));
	$('#upload-ignored').classList.toggle('d-none', !contents.ignored.length);
	$('#upload-ignored summary').innerText = `Can't be imported (${contents.ignored.length})`;
	$('#upload-ignored div').innerText = contents.ignored.join(", ");
	$('#upload-choice').classList.toggle('d-none', !contents.parts.length && !contents.ignored.length);
	updateUploadChoice();
}

function updateUploadChoice() {
	const checks = [...$$('.upload-part-check')];
	const all = checks.every(check => check.checked);
	$('#upload-import').disabled = !checks.some(check => check.checked);
	$('#upload-all').innerText = all ? "Select none" : "Select all";
	$('#upload-all').classList.toggle('d-none', !checks.length);
}

async function importUploads() {
	const owner = await getOwner();
	const chosen = [...$$('.upload-part-check:checked')].map(check => ({
		...uploads.parts[check.dataset.index],
		skipPromotions: $('.upload-part-promotions input', check.closest('.list-group-item')).checked
	}));
	chosen.sort((a, b) => a.bytes - b.bytes); // the quick ones first

	const files = chosen.flatMap(part => part.files.map(({ data_source, filenames }) => {
		const plan = { data_source_name: data_source, filenames };
		if (["media", "calendar", "google_location", "google_takeout_activity"].includes(data_source)) {
			plan.data_source_options = { owner_entity_id: owner.id };
		}
		if (data_source == "email") {
			// labels are in the language of the account
			const skip = ["Spam", "Trash", "Cestino", "Drafts", "Bozze", "Chat"];
			if (part.skipPromotions) {
				skip.push("Category promotions", "Category social", "Categoria: Promozioni", "Categoria: Social");
			}
			plan.data_source_options = { gmail_skip_labels: skip };
		}
		return plan;
	}));

	const repoID = tlz.openRepos[0].instance_id;
	const { job_id } = await app.Import({
		repo: repoID,
		job: {
			plan: { files },
			processing_options: {
				infer_time_zone: true,
				item_unique_constraints: {
					latlon: true,
					filename: true,
					timestamp: true,
					classification_name: true,
					data: true
				}
			}
		}
	});
	delete tlz.jobStats[job_id];
	navigateSPA(`/jobs/${repoID}/${job_id}`, true);
}

on('change', '#upload-input', event => {
	addUploads(event.target.files);
	event.target.value = "";
});

on('dragover', '#upload-drop', event => event.preventDefault());

on('drop', '#upload-drop', event => {
	event.preventDefault();
	addUploads(event.dataTransfer.files);
});

on('change', '.upload-part-check', () => updateUploadChoice());

on('click', '#upload-all', () => {
	const checks = [...$$('.upload-part-check')];
	const check = !checks.every(c => c.checked);
	checks.forEach(c => { c.checked = check; });
	updateUploadChoice();
});

on('click', '#upload-import', async event => {
	event.target.disabled = true;
	try {
		await importUploads();
	} catch (e) {
		$('#upload-error').innerText = e?.error?.message || "The import could not be started.";
		event.target.disabled = false;
	}
});

on('click', '#upload-delete', async () => {
	if (!confirm("Delete the uploaded files? What you imported from them stays in your archive.")) {
		return;
	}
	try {
		await app.DeleteUploads();
		$('#upload-choice').classList.add('d-none');
		$('#upload-status').innerText = "";
		$('#upload-error').innerText = "";
		await refreshUploads();
	} catch (e) {
		$('#upload-error').innerText = e?.error?.message || "The files could not be deleted.";
	}
});
