// What was done in one's own repositories: commits, releases and new repositories.

const githubPage = 200;
let githubItems = [], githubInHomelab = null, githubShown = githubPage;

tlz.pageControllers["/pages/github.html"] = {
	async render() {
		githubShown = githubPage;
		const [found, integrations] = await Promise.all([
			app.SearchItems({
				repo: tlz.openRepos[0].instance_id, data_source: ["github_activity"], classification: ["event"],
				flat: true, sort: "DESC", limit: -1,
			}),
			app.Integrations().catch(() => null),
		]);
		githubItems = (found.items || []).filter(item => item.timestamp && item.metadata?.Type == "github");
		const source = integrations?.status?.fonti.find(f => f.nome == "github");
		githubInHomelab = source?.homelab || null; // unknown if the sync service is not responding
		$('#github-setup').classList.toggle('d-none', !source || source.attiva);

		const names = [...new Set(githubItems.map(item => item.metadata.Repository))].sort((a, b) => a.localeCompare(b));
		$('#github-repository').replaceChildren(new Option("All repositories", ""), ...names.map(name => new Option(name, name)));
		$('#github-repository').classList.toggle('d-none', names.length < 2);
		showGitHub();
	},
};

function showGitHub() {
	const chosen = $('#github-repository').value;
	$('#github-homelab-row').classList.toggle('d-none', !chosen || !githubInHomelab);
	$('#github-homelab').checked = !!githubInHomelab?.includes(chosen);
	const items = githubItems.filter(item => !chosen || item.metadata.Repository == chosen);
	const days = new Map();
	for (const item of items.slice(0, githubShown)) {
		const time = luxon.DateTime.fromISO(item.timestamp).setLocale('en-GB'), iso = time.toISODate();
		if (!days.has(iso)) {
			days.set(iso, { time, repositories: new Map() });
		}
		const { repositories } = days.get(iso), name = item.metadata.Repository;
		repositories.set(name, [...(repositories.get(name) || []), item]);
	}
	$('#github-days').replaceChildren(...[...days.values()].map(({ time, repositories }) => {
		const day = document.createElement('section'), title = document.createElement('h3'), card = document.createElement('div');
		day.className = "github-day";
		title.innerText = time.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long', ...(time.year == luxon.DateTime.now().year ? {} : { year: 'numeric' }) });
		card.className = "card";
		card.append(...[...repositories].map(([name, entries]) => githubRepository(name, entries)));
		day.append(title, card);
		return day;
	}));
	$('#github-empty').classList.toggle('d-none', !!items.length);
	$('#github-more').classList.toggle('d-none', items.length <= githubShown);
}

function githubRepository(name, entries) {
	const row = document.createElement('div'), title = document.createElement('h4'), list = document.createElement('ul');
	row.className = "github-repository";
	title.innerText = name;
	list.append(...entries.map(item => {
		const entry = document.createElement('li'), link = document.createElement('a');
		link.innerText = item.data_text.split("\n")[0];
		if (item.metadata.URL?.startsWith("https://")) {
			link.href = item.metadata.URL;
			link.target = "_blank";
			link.rel = "noopener";
		}
		if (item.metadata.Kind == "release") {
			link.className = "badge bg-green-lt";
		}
		entry.append(link);
		return entry;
	}));
	row.append(title, list);
	return row;
}

on('change', '#github-repository', () => {
	githubShown = githubPage;
	showGitHub();
});

on('change', '#github-homelab', async event => {
	const chosen = $('#github-repository').value;
	const homelab = githubInHomelab.filter(name => name != chosen).concat(event.target.checked ? chosen : []);
	try {
		await app.IntegrationsConfig({ name: "github", homelab });
		githubInHomelab = homelab;
	} catch {
		notify({ type: "danger", title: "The change was not saved" });
	}
	if ($('#github-homelab')) {
		showGitHub();
	}
});

on('click', '#github-more', () => {
	githubShown += githubPage;
	showGitHub();
});
