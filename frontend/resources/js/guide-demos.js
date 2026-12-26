// Animated demos of the steps in the archive guide. They are redrawn to look like the
// real websites, not recorded, so nobody's account is shown and a step can be corrected
// here when a website changes. Everything on screen is worked out from the current time,
// so a demo can be paused, stepped through, or saved as a video frame by frame.
//
// Each step has one or more "beats", and each beat has:
//   screen   which drawing to show
//   scroll   how far down the screen has scrolled by the end of the beat (optional)
//   target   what the pointer goes to and clicks (optional)
//   type     text that appears in the address bar after the click (optional)
//   on, off  what gains or loses the "on" class after the click (optional lists); an
//            element with a data-group takes it from the others in its group
//   length   how long the beat lasts, in milliseconds (optional)
//
// The Google screens follow pictures of Google Takeout from May 2026, and the
// sign-in page as it was in December 2026.
const googleName = '<span class="g-name"><i>G</i><i>o</i><i>o</i><i>g</i><i>l</i><i>e</i></span>';

function googleProduct(name, description, color, ticked = true) {
	return `
		<div class="g-product">
			<span class="g-icon" style="background: ${color}">${name[0]}</span>
			<div><b>${name}</b><br><small>${description}</small></div>
			<span class="g-tick ${ticked ? 'on' : ''}"></span>
			<div class="g-chips"><span>Multiple formats</span></div>
		</div>`;
}

function googleSelect(id, label, value, choices) {
	return `
		<small>${label}</small>
		<div class="g-select g-select-${id}" data-el="${id}">
			${choices.map((choice, i) => `<span class="g-value ${choice === value ? 'on' : ''}" data-group="${id}-value" data-el="${id}-value-${i}">${choice}</span>`).join('')}
			<div class="g-menu" data-el="${id}-menu">${choices.map((choice, i) => `<div data-el="${id}-${i}">${choice}</div>`).join('')}</div>
		</div>`;
}

const archiveDemos = {
	google: {
		screens: {
			email: `
				<div class="g-signin">
					${googleName}
					<h1>Sign in</h1>
					<p>Use your Google Account</p>
					<div class="g-field"><small>Email or phone</small>you@gmail.com</div>
					<div class="g-end"><span class="g-link">Create account</span><span class="g-square" data-el="email-next">Next</span></div>
				</div>`,
			password: `
				<div class="g-signin">
					${googleName}
					<h1>Welcome</h1>
					<p>you@gmail.com</p>
					<div class="g-field"><small>Enter your password</small>••••••••••</div>
					<div class="g-end"><span class="g-link">Forgot password?</span><span class="g-square" data-el="password-next">Next</span></div>
				</div>`,
			list: `
				<div class="g-bar">← &nbsp; Google Takeout</div>
				<div class="g-section g-stuck"><i>1</i>Select data to include<small>65 of 66 selected</small></div>
				<div class="demo-scroll">
					<div class="g-card">
						<div class="g-products"><b>Products</b><span class="g-link">Deselect all</span></div>
						${googleProduct('Access Log Activity', 'Collection of account activity logs', '#5f6368', false)}
						${googleProduct('Alerts', 'User Google Alerts subscriptions', '#f2a600')}
						${googleProduct('Calendar', 'Your calendar data', '#1a73e8')}
						${googleProduct('Contacts', 'Your contacts and their photos', '#1a73e8')}
						${googleProduct('Drive', 'Files that you own in Drive', '#188038')}
						${googleProduct('Google Photos', 'Your photos and videos from Google Photos', '#d93025')}
						${googleProduct('Mail', 'Messages and attachments in Gmail', '#d93025')}
						${googleProduct('YouTube and YouTube Music', 'Your videos, comments and history', '#d93025')}
						<div class="g-end g-foot"><span></span><span class="g-round" data-el="next">Next step</span></div>
					</div>
				</div>`,
			options: `
				<div class="g-bar">← &nbsp; Google Takeout</div>
				<div class="g-section g-stuck"><i>2</i>Choose file type, frequency &amp; destination</div>
				<div class="demo-scroll">
					<div class="g-card g-options">
						<b>Destination</b>
						${googleSelect('send', 'Transfer to:', 'Send download link via email', ['Send download link via email', 'Add to Drive', 'Add to Dropbox', 'Add to Box'])}
						<b>Frequency</b>
						<div class="g-radio" data-group="often" data-el="once">Export once<br><small>1 export</small></div>
						<div class="g-radio" data-group="often">Export every 2 months for 1 year<br><small>6 exports</small></div>
						<b>File type &amp; size</b>
						${googleSelect('type', 'File type:', '.zip', ['.zip', '.tgz'])}
						<small>Zip files can be opened on almost any computer</small>
						${googleSelect('size', 'File size:', '2 GB', ['1 GB', '2 GB', '4 GB', '10 GB', '50 GB'])}
						<div class="g-end g-foot"><span></span><span class="g-round" data-el="create">Create export</span></div>
					</div>
				</div>`,
			progress: `
				<div class="g-bar">← &nbsp; Google Takeout</div>
				<div class="demo-scroll">
					<div class="g-card g-done">
						<div class="g-section"><i>✓</i>Select data to include<small>65 of 66 selected</small></div>
						<div class="g-section"><i>✓</i>Choose file type, frequency &amp; destination</div>
					</div>
					<div class="g-card g-progress">
						<b>Export progress</b>
						<p>Google is creating a copy of your data.<br>This process can take a long time (possibly hours or days) to complete. You’ll receive an email when your export is done.</p>
					</div>
				</div>`,
			mail: `
				<div class="g-mail">
					<h1>Your Google data is ready to download</h1>
					<p><b>Google Takeout</b> <small>&lt;noreply@google.com&gt;<br>to me</small></p>
					<div class="g-letter">
						${googleName}
						<h1>Your account, your data.</h1>
						<p>We’ve finished creating a copy of the Google data you requested.</p>
						<span class="g-square" data-el="manage">Manage Google Takeout request</span>
					</div>
				</div>`,
			files: `
				<div class="g-bar">← &nbsp; Google Takeout</div>
				<div class="g-shade"></div>
				<div class="g-dialog">
					<h1>Download data</h1>
					<div>Part 1 of 2<span class="g-download" data-el="file-1">Download</span></div>
					<div>Part 2 of 2<span class="g-download" data-el="file-2">Download</span></div>
				</div>`
		},
		steps: [
			{ n: 1, caption: 'Go to takeout.google.com', beats: [
				{ screen: 'blank', target: 'address', type: 'takeout.google.com' }
			] },
			{ n: 1, caption: 'Sign in with your own account', beats: [
				{ screen: 'email', target: 'email-next', length: 4000 },
				{ screen: 'password', target: 'password-next', length: 4000 }
			] },
			{ n: 2, caption: 'Most boxes are already ticked. Leave them as they are.', beats: [
				{ screen: 'list' }
			] },
			{ n: 3, caption: 'Scroll to the bottom and click “Next step”', beats: [
				{ screen: 'list', scroll: 745, target: 'next' }
			] },
			{ n: 4, caption: 'Under “Transfer to”, choose “Send download link via email”', beats: [
				{ screen: 'options', target: 'send', on: ['send-menu'], length: 3900 },
				{ screen: 'options', target: 'send-0', on: ['send-value-0'], off: ['send-menu'], length: 4800 }
			] },
			{ n: 5, caption: 'Choose “Export once”', beats: [
				{ screen: 'options', target: 'once', on: ['once'] }
			] },
			{ n: 6, caption: 'For file type, choose “.zip”', beats: [
				{ screen: 'options', scroll: 230, target: 'type', on: ['type-menu'], length: 3900 },
				{ screen: 'options', scroll: 230, target: 'type-0', on: ['type-value-0'], off: ['type-menu'], length: 4800 }
			] },
			{ n: 7, caption: 'For file size, choose “50 GB”', beats: [
				{ screen: 'options', scroll: 437, target: 'size', on: ['size-menu'], length: 3900 },
				{ screen: 'options', scroll: 437, target: 'size-4', on: ['size-value-4'], off: ['size-menu'], length: 4800 }
			] },
			{ n: 8, caption: 'Click “Create export”', beats: [
				{ screen: 'options', scroll: 437, target: 'create', length: 4000 },
				{ screen: 'progress', length: 3500 }
			] },
			{ n: 1, part: 'Download it', caption: 'Later, click the blue button in Google’s email', beats: [
				{ screen: 'mail', address: 'Your email', target: 'manage' }
			] },
			{ n: 2, part: 'Download it', caption: 'Download every file. There may be more than one.', beats: [
				{ screen: 'files', address: 'takeout.google.com', target: 'file-1', on: ['file-1'], length: 4000 },
				{ screen: 'files', target: 'file-2', on: ['file-2'] }
			] }
		]
	}
};

class ArchiveDemo {
	// times within a beat, in milliseconds
	static beatLength = 5500;
	static moveStart = 1400;
	static moveEnd = 2800;
	static click = 3100;
	static typeLength = 1300;

	constructor(container, demo) {
		this.demo = demo;
		this.time = 0;
		this.length = 0;
		this.beats = demo.steps.flatMap((step, stepIndex) => step.beats.map(beat => {
			const start = this.length;
			this.length += beat.length || ArchiveDemo.beatLength;
			return { ...beat, step, stepIndex, start, end: this.length };
		}));
		this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

		container.innerHTML = `
			<div class="demo-frame">
				<div class="demo-stage" aria-hidden="true">
					<div class="demo-address"><span data-el="address"></span></div>
					<div class="demo-view">
						<div class="demo-screen" data-screen="blank"></div>
						${Object.entries(demo.screens).map(([name, html]) => `<div class="demo-screen" data-screen="${name}">${html}</div>`).join('')}
					</div>
					<div class="demo-note">Made for this guide. Your screen may look a little different.</div>
					<div class="demo-caption"><span class="demo-number"></span><span class="demo-caption-text"></span></div>
					<div class="demo-ripple"></div>
					<svg class="demo-pointer" viewBox="0 0 24 24"><path d="M4 2l15 12h-7l4 7.5l-3 1.5l-4 -7.7l-5 4.7z"/></svg>
				</div>
			</div>
			<div class="demo-controls">
				<button type="button" class="btn btn-primary" data-demo="play">Play</button>
				<button type="button" class="btn" data-demo="back">Previous step</button>
				<button type="button" class="btn" data-demo="next">Next step</button>
				<span class="demo-position"></span>
			</div>
			<div class="visually-hidden" aria-live="polite"></div>`;

		this.frame = $('.demo-frame', container);
		this.stage = $('.demo-stage', container);
		this.position = $('.demo-position', container);
		this.live = $('[aria-live]', container);
		this.playButton = $('[data-demo=play]', container);
		this.initiallyOn = [...$$('.on', this.stage)];

		this.playButton.addEventListener('click', () => this.playing ? this.pause() : this.play());
		$('[data-demo=back]', container).addEventListener('click', () => this.goTo(this.stepIndex() - 1));
		$('[data-demo=next]', container).addEventListener('click', () => this.goTo(this.stepIndex() + 1));

		// the drawing has a fixed size, and is scaled to the space available
		this.resizer = new ResizeObserver(() => {
			this.stage.style.transform = `scale(${this.frame.clientWidth / this.stage.offsetWidth})`;
		});
		this.resizer.observe(this.frame);

		this.render();
	}

	stepIndex() {
		return this.beats[this.beatIndex()].stepIndex;
	}

	beatIndex() {
		const index = this.beats.findIndex(beat => this.time < beat.end);
		return index < 0 ? this.beats.length - 1 : index;
	}

	play() {
		if (this.time >= this.length) this.time = 0;
		this.playing = true;
		this.playButton.innerText = 'Pause';
		let last = performance.now();
		const tick = now => {
			if (!this.playing) return;
			this.time = Math.min(this.time + now - last, this.length);
			last = now;
			this.render();
			if (this.time >= this.length) {
				this.pause();
			} else {
				requestAnimationFrame(tick);
			}
		};
		requestAnimationFrame(tick);
	}

	pause() {
		this.playing = false;
		this.playButton.innerText = this.time >= this.length ? 'Play again' : this.time ? 'Continue' : 'Play';
	}

	// someone stepping through by hand sees the finished step, not the start of it
	goTo(index) {
		index = Math.max(0, Math.min(index, this.demo.steps.length - 1));
		this.time = this.beats.findLast(beat => beat.stepIndex === index).end - 1;
		this.pause();
		this.render();
		this.live.innerText = this.describe(this.demo.steps[index]);
	}

	describe(step) {
		return `${step.part ? step.part + ', step' : 'Step'} ${step.n}. ${step.caption}`;
	}

	destroy() {
		this.playing = false;
		this.resizer.disconnect();
	}

	el(name) {
		return $(`[data-el=${name}]`, this.stage);
	}

	// the middle of an element, in the drawing's own coordinates
	middleOf(name) {
		const scale = this.stage.getBoundingClientRect().width / this.stage.offsetWidth || 1;
		const stage = this.stage.getBoundingClientRect();
		const rect = this.el(name).getBoundingClientRect();
		return {
			x: (rect.left - stage.left + Math.min(rect.width / 2, 120 * scale)) / scale,
			y: (rect.top - stage.top + rect.height / 2) / scale
		};
	}

	showScreen(name, scroll) {
		$$('.demo-screen', this.stage).forEach(el => el.classList.toggle('d-block', el.dataset.screen === name));
		const scroller = $(`[data-screen=${name}] .demo-scroll`, this.stage);
		if (scroller) scroller.style.transform = `translateY(${-scroll}px)`;
	}

	turnOn(name) {
		const el = this.el(name);
		if (el.dataset.group) {
			$$(`[data-group=${el.dataset.group}]`, this.stage).forEach(other => other.classList.remove('on'));
		}
		el.classList.add('on');
	}

	render() {
		const { moveStart, moveEnd, click, typeLength } = ArchiveDemo;
		const index = this.beatIndex();
		const beat = this.beats[index];
		const now = this.time - beat.start;

		// a value that goes smoothly from 0 to 1 between two times
		const progress = (from, to) => {
			const x = Math.max(0, Math.min((now - from) / (to - from), 1));
			return this.reducedMotion ? Math.round(x) : x * x * (3 - 2 * x);
		};
		const clicked = beat.target && now >= click;

		// replay everything that was clicked before now
		$$('.on', this.stage).forEach(el => el.classList.remove('on'));
		this.initiallyOn.forEach(el => el.classList.add('on'));
		let address = '';
		this.beats.slice(0, index + 1).forEach((b, i) => {
			const done = i < index || clicked;
			if (done) {
				b.on?.forEach(name => this.turnOn(name));
				b.off?.forEach(name => this.el(name).classList.remove('on'));
			}
			if (b.type && done) {
				const typed = i < index ? 1 : Math.min((now - click) / typeLength, 1);
				address = b.type.slice(0, Math.ceil(b.type.length * typed));
			}
			if (b.address) address = b.address;
		});
		this.el('address').innerText = address;

		// the pointer waits where the last click was, then goes to this beat's target;
		// its start is measured on the screen where that click happened
		const previous = this.beats.slice(0, index).findLast(b => b.target);
		let from = { x: 480, y: 330 };
		if (previous) {
			this.showScreen(previous.screen, previous.scroll || 0);
			from = this.middleOf(previous.target);
		}

		// scrolling happens before the pointer sets off
		const scrollTo = beat.scroll || 0;
		const before = this.beats[index - 1];
		const scrollFrom = before?.screen === beat.screen ? before.scroll || 0 : 0;
		this.showScreen(beat.screen, scrollTo);
		const to = beat.target ? this.middleOf(beat.target) : from;
		this.showScreen(beat.screen, scrollFrom + (scrollTo - scrollFrom) * progress(0, moveStart));

		const moved = progress(moveStart, moveEnd);
		const x = from.x + (to.x - from.x) * moved;
		const y = from.y + (to.y - from.y) * moved;
		$('.demo-pointer', this.stage).style.transform = `translate(${x}px, ${y}px)`;

		const ripple = clicked ? Math.min((now - click) / 600, 1) : 1;
		const rippleEl = $('.demo-ripple', this.stage);
		rippleEl.style.opacity = (1 - ripple) * 0.7;
		rippleEl.style.transform = `translate(${to.x}px, ${to.y}px) scale(${this.reducedMotion ? 1 : 0.3 + ripple})`;

		$$('.demo-target', this.stage).forEach(el => el.classList.remove('demo-target'));
		if (beat.target && now >= moveStart) this.el(beat.target).classList.add('demo-target');

		$('.demo-number', this.stage).innerText = beat.step.n;
		$('.demo-caption-text', this.stage).innerText = beat.step.caption;
		this.position.innerText = `${beat.step.part || 'Ask for your archive'}: step ${beat.step.n}`;
	}
}
