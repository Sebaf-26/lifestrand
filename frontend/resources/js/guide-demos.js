// Animated demos of the steps in the archive guide. They are drawings, not recordings
// of the real websites, so nobody's account is shown and a step can be corrected here
// when a website changes. Everything on screen is worked out from the current time,
// so a demo can be paused, stepped through, or saved as a video frame by frame.
//
// Each step has:
//   n        the step's number in the written guide
//   caption  what the person should do
//   screen   which drawing to show
//   scroll   how far down the screen has scrolled when the pointer arrives (optional)
//   target   what the pointer goes to and clicks (optional)
//   type     text that appears in the target after the click (optional)
//   on       what gains the "on" class after the click (optional); an element whose
//            data-group matches loses it, like a radio button
const archiveDemos = {
	google: {
		title: 'Google',
		screens: {
			signin: `
				<div class="demo-panel demo-center">
					<div class="demo-title">Sign in to Google</div>
					<div class="demo-field">you@gmail.com</div>
					<div class="demo-field">••••••••••</div>
					<div class="demo-button" data-el="signin">Sign in</div>
				</div>`,
			list: `
				<div class="demo-panel">
					<div class="demo-title">Choose what to include</div>
					${['Calendar', 'Contacts', 'Drive', 'Google Photos', 'Keep', 'Location history', 'Mail', 'Tasks', 'YouTube'].map(name => `
						<div class="demo-row">${name}<span class="demo-tick on"></span></div>`).join('')}
					<div class="demo-row demo-row-end"><div class="demo-button" data-el="next">Next step</div></div>
				</div>`,
			options: `
				<div class="demo-panel">
					<div class="demo-option"><div>Delivery method</div>
						<span class="demo-choice" data-group="delivery" data-el="email">Send download link via email</span>
						<span class="demo-choice" data-group="delivery">Add to Drive</span>
					</div>
					<div class="demo-option"><div>How often</div>
						<span class="demo-choice" data-group="often" data-el="once">One-time archive</span>
						<span class="demo-choice" data-group="often">Every 2 months</span>
					</div>
					<div class="demo-option"><div>File type</div>
						<span class="demo-choice" data-group="type" data-el="zip">.zip</span>
						<span class="demo-choice" data-group="type">.tgz</span>
					</div>
					<div class="demo-option"><div>File size</div>
						<span class="demo-choice on" data-group="size">2 GB</span>
						<span class="demo-choice" data-group="size">10 GB</span>
						<span class="demo-choice" data-group="size" data-el="size">50 GB</span>
					</div>
					<div class="demo-row demo-row-end"><div class="demo-button" data-el="create">Create export</div></div>
					<div class="demo-cover" data-el="started">
						<div class="demo-title">Your archive is being made</div>
						<div>This can take a few minutes or a few days.</div>
					</div>
				</div>`,
			mail: `
				<div class="demo-panel">
					<div class="demo-mail-from">From: Google</div>
					<div class="demo-title">Your archive is ready</div>
					<p>You asked for a copy of your data.</p>
					<div class="demo-button" data-el="open">Download archive</div>
				</div>`,
			files: `
				<div class="demo-panel">
					<div class="demo-title">Your files</div>
					<div class="demo-row">Part 1 of 2 <div class="demo-button" data-el="file1">Download</div></div>
					<div class="demo-row">Part 2 of 2 <div class="demo-button" data-el="file2">Download</div></div>
				</div>`
		},
		steps: [
			{ n: 1, caption: 'Go to takeout.google.com', screen: 'blank', target: 'address', type: 'takeout.google.com' },
			{ n: 1, caption: 'Sign in with your own account', screen: 'signin', target: 'signin' },
			{ n: 2, caption: 'Most boxes are already ticked. Leave them as they are.', screen: 'list' },
			{ n: 3, caption: 'Scroll to the bottom and click “Next step”', screen: 'list', scroll: 330, target: 'next' },
			{ n: 4, caption: 'Choose “Send download link via email”', screen: 'options', target: 'email', on: 'email' },
			{ n: 5, caption: 'Choose “One-time archive”', screen: 'options', target: 'once', on: 'once' },
			{ n: 6, caption: 'For file type, choose “.zip”', screen: 'options', target: 'zip', on: 'zip' },
			{ n: 7, caption: 'For size, choose “50 GB”', screen: 'options', target: 'size', on: 'size' },
			{ n: 8, caption: 'Click “Create export”', screen: 'options', target: 'create', on: 'started' },
			{ n: 1, part: 'Download it', caption: 'Later, in Google’s email, click “Download archive”', screen: 'mail', address: 'Your email', target: 'open' },
			{ n: 2, part: 'Download it', caption: 'Download every file. There may be more than one.', screen: 'files', address: 'takeout.google.com', target: 'file1', on: 'file1' },
			{ n: 2, part: 'Download it', caption: 'Download every file. There may be more than one.', screen: 'files', target: 'file2', on: 'file2' }
		]
	}
};

class ArchiveDemo {
	// times within a step, in milliseconds
	static stepLength = 5500;
	static moveStart = 1400;
	static moveEnd = 2800;
	static click = 3100;
	static typeLength = 1300;

	constructor(container, demo) {
		this.demo = demo;
		this.time = 0;
		this.length = demo.steps.length * ArchiveDemo.stepLength;
		this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

		container.innerHTML = `
			<div class="demo-frame">
				<div class="demo-stage" aria-hidden="true">
					<div class="demo-address"><span data-el="address"></span></div>
					<div class="demo-view">
						<div class="demo-screen" data-screen="blank"></div>
						${Object.entries(demo.screens).map(([name, html]) => `<div class="demo-screen" data-screen="${name}">${html}</div>`).join('')}
					</div>
					<div class="demo-note">Drawing. The real page will look different.</div>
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
		return Math.min(Math.floor(this.time / ArchiveDemo.stepLength), this.demo.steps.length - 1);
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
		this.time = (index + 1) * ArchiveDemo.stepLength - 1;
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
		$$('.demo-screen', this.stage).forEach(el => {
			el.classList.toggle('d-block', el.dataset.screen === name);
			el.style.transform = `translateY(${-scroll}px)`;
		});
	}

	turnOn(name) {
		const el = this.el(name);
		if (el.dataset.group) {
			$$(`[data-group=${el.dataset.group}]`, this.stage).forEach(other => other.classList.remove('on'));
		}
		el.classList.add('on');
	}

	render() {
		const { moveStart, moveEnd, click, typeLength, stepLength } = ArchiveDemo;
		const index = this.stepIndex();
		const step = this.demo.steps[index];
		const now = this.time - index * stepLength;

		let moved = Math.max(0, Math.min((now - moveStart) / (moveEnd - moveStart), 1));
		moved = this.reducedMotion ? Math.round(moved) : moved * moved * (3 - 2 * moved);
		const clicked = step.target && now >= click;

		// replay everything that was clicked before now
		$$('.on', this.stage).forEach(el => el.classList.remove('on'));
		this.initiallyOn.forEach(el => el.classList.add('on'));
		let address = '';
		this.demo.steps.slice(0, index + 1).forEach((s, i) => {
			const done = i < index || clicked;
			if (s.on && done) this.turnOn(s.on);
			if (s.type && done) {
				const typed = i < index ? 1 : Math.min((now - click) / typeLength, 1);
				address = s.type.slice(0, Math.ceil(s.type.length * typed));
			}
			if (s.address) address = s.address;
		});
		this.el('address').innerText = address;

		// the pointer waits where the last click was, then goes to this step's target;
		// its start is measured on the screen where that click happened
		const previous = this.demo.steps.slice(0, index).findLast(s => s.target);
		let from = { x: 480, y: 330 };
		if (previous) {
			this.showScreen(previous.screen, previous.scroll || 0);
			from = this.middleOf(previous.target);
		}
		// scrolling happens before the pointer sets off
		const scrolled = this.reducedMotion ? 1 : Math.max(0, Math.min(now / moveStart, 1));
		this.showScreen(step.screen, step.scroll || 0);
		const to = step.target ? this.middleOf(step.target) : from;
		this.showScreen(step.screen, (step.scroll || 0) * scrolled);

		const x = from.x + (to.x - from.x) * moved;
		const y = from.y + (to.y - from.y) * moved;
		$('.demo-pointer', this.stage).style.transform = `translate(${x}px, ${y}px)`;

		const ripple = clicked ? Math.min((now - click) / 600, 1) : 1;
		const rippleEl = $('.demo-ripple', this.stage);
		rippleEl.style.opacity = 1 - ripple;
		rippleEl.style.transform = `translate(${to.x}px, ${to.y}px) scale(${this.reducedMotion ? 1 : 0.3 + ripple})`;

		$$('.demo-target', this.stage).forEach(el => el.classList.remove('demo-target'));
		if (step.target && now >= moveStart) this.el(step.target).classList.add('demo-target');

		$('.demo-number', this.stage).innerText = step.n;
		$('.demo-caption-text', this.stage).innerText = step.caption;
		this.position.innerText = `${step.part || 'Ask for your archive'}: step ${step.n}`;
	}
}
