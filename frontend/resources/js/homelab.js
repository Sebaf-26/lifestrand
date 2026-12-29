// What was changed on the servers at home and why, and the log of what happened there.

const homelabSources = ["proxmox", "claude_code"], homelabPage = 200;
let homelabItems = [], homelabView = "changes", homelabShown = homelabPage;

tlz.pageControllers["/pages/homelab.html"] = {
	async render() {
		homelabView = "changes";
		homelabShown = homelabPage;
		const integrations = await app.Integrations().catch(() => null);
		// the repositories about the servers, chosen in the page of GitHub
		const repositories = integrations?.status?.fonti.find(f => f.nome == "github")?.homelab || [];
		const found = await app.SearchItems({
			repo: tlz.openRepos[0].instance_id, data_source: [...homelabSources, ...(repositories.length ? ["github_activity"] : [])],
			classification: ["event"], flat: true, sort: "DESC", limit: -1,
		});
		homelabItems = (found.items || []).filter(item => item.timestamp && (item.metadata?.Type == "homelab"
			|| (item.metadata?.Kind == "commit" && repositories.includes(item.metadata.Repository))));
		showHomelabSetup(integrations?.status?.fonti || []);
		showHomelab();
	},
};

function showHomelabSetup(sources) {
	$('#homelab-setup').replaceChildren(...sources.filter(s => homelabSources.includes(s.nome) && !s.attiva).map(s => {
		const link = document.createElement('a');
		link.className = "btn btn-primary";
		link.href = `/integrations?setup=${s.nome}`;
		link.innerText = `Set up ${integrationInfo[s.nome].title}`;
		return link;
	}));
	$('#homelab-setup').classList.toggle('d-none', !$('#homelab-setup').childElementCount);
}

function showHomelab() {
	const log = homelabView == "log";
	const items = homelabItems.filter(item => log ? item.data_source_name == "proxmox" : item.metadata.Kind != "log");
	$('#homelab-views').classList.toggle('d-none', !homelabItems.length);
	for (const button of $$('#homelab-views button')) {
		button.classList.toggle('active', button.dataset.homelab == homelabView);
		button.setAttribute('aria-pressed', button.dataset.homelab == homelabView);
	}

	const days = [];
	for (const item of items.slice(0, homelabShown)) {
		const time = luxon.DateTime.fromISO(item.timestamp).setLocale('en-GB'), iso = time.toISODate();
		if (days[days.length - 1]?.iso != iso) {
			days.push({ iso, time, rows: [] });
		}
		days[days.length - 1].rows.push(homelabEntry(item, time));
	}
	$('#homelab-days').replaceChildren(...days.map(({ time, rows }) => {
		const day = document.createElement('section'), title = document.createElement('h3'), card = document.createElement('div');
		day.className = "homelab-day";
		title.innerText = time.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long', ...(time.year == luxon.DateTime.now().year ? {} : { year: 'numeric' }) });
		card.className = "card";
		card.append(...rows);
		day.append(title, card);
		return day;
	}));
	$('#homelab-empty').innerText = log ? "No log yet" : "No changes yet";
	$('#homelab-empty').classList.toggle('d-none', !!items.length);
	$('#homelab-more').classList.toggle('d-none', items.length <= homelabShown);
}

function homelabEntry(item, time) {
	const row = document.createElement('div'), clock = document.createElement('span'), icon = document.createElement('img'), text = document.createElement('div');
	row.className = "homelab-entry";
	clock.className = "text-secondary";
	clock.innerText = time.toFormat('HH:mm');
	const info = integrationInfo[item.data_source_name == "github_activity" ? "github" : item.data_source_name];
	icon.src = `/ds-image/${info.icon}`;
	icon.alt = info.title;
	text.className = "homelab-text";
	if (item.metadata.Kind == "commit") {
		const link = document.createElement('a');
		link.innerText = item.data_text.split("\n")[0];
		link.className = "text-reset";
		if (item.metadata.URL?.startsWith("https://")) {
			link.href = item.metadata.URL;
			link.target = "_blank";
			link.rel = "noopener";
		}
		text.append(link);
	} else {
		text.innerText = item.data_text;
	}
	if (item.metadata.Failed) {
		text.classList.add('text-danger');
	}
	if (item.metadata.Detail) {
		const detail = document.createElement('div');
		detail.className = "text-secondary small";
		detail.innerText = item.metadata.Detail;
		text.append(detail);
	}
	row.append(clock, icon, text);
	return row;
}

on('click', '[data-homelab]', event => {
	homelabView = event.target.closest('[data-homelab]').dataset.homelab;
	homelabShown = homelabPage;
	showHomelab();
});

on('click', '#homelab-more', () => {
	homelabShown += homelabPage;
	showHomelab();
});
