// Everything works without this script, except for searching. It
// never contacts the Internet, and it doesn't save anything.
(function () {
	"use strict";

	// open the email or details that a link points to
	function openTarget() {
		const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
		if (target && target.tagName === "DETAILS") {
			target.open = true;
			target.scrollIntoView();
		}
	}
	addEventListener("hashchange", openTarget);
	openTarget();

	// show pictures on top of the page, instead of leaving it
	const pictures = Array.from(document.querySelectorAll("a.picture"));
	if (pictures.length && window.HTMLDialogElement) {
		const dialog = document.createElement("dialog");
		dialog.setAttribute("aria-label", "Picture");
		const button = (text, action) => {
			const b = document.createElement("button");
			b.type = "button";
			b.textContent = text;
			b.addEventListener("click", action);
			return b;
		};
		let current = 0;
		const bar = document.createElement("div");
		const previous = button("Previous", () => show(current - 1));
		const next = button("Next", () => show(current + 1));
		const close = button("Close", () => dialog.close());
		bar.append(previous, next, close);
		const image = document.createElement("img");
		const caption = document.createElement("p");
		caption.setAttribute("aria-live", "polite");
		dialog.append(bar, image, caption);
		document.body.append(dialog);

		const show = (index) => {
			if (index < 0 || index >= pictures.length) {
				return;
			}
			current = index;
			const link = pictures[index];
			const small = link.querySelector("img");
			image.src = link.href;
			image.alt = small ? small.alt : link.textContent;
			const date = link.parentElement.querySelector(".caption > .small");
			caption.textContent = [image.alt, date && !image.alt.includes(date.textContent) ? date.textContent : ""].filter(Boolean).join(" - ");
			// a disabled button can't keep the focus
			previous.disabled = index === 0;
			next.disabled = index === pictures.length - 1;
			if (dialog.open && (document.activeElement === document.body || document.activeElement.disabled)) {
				close.focus();
			}
		};
		pictures.forEach((link, index) => link.addEventListener("click", (event) => {
			if (event.ctrlKey || event.metaKey || event.shiftKey) {
				return;
			}
			event.preventDefault();
			show(index);
			dialog.showModal();
			close.focus();
		}));
		dialog.addEventListener("keydown", (event) => {
			if (event.key === "ArrowLeft") {
				show(current - 1);
			} else if (event.key === "ArrowRight") {
				show(current + 1);
			}
		});
		dialog.addEventListener("close", () => {
			image.removeAttribute("src");
			pictures[current].focus();
		});
	}

	// search
	const form = document.getElementById("search");
	if (form) {
		const files = Number(form.dataset.files);
		const query = document.getElementById("query");
		const status = document.getElementById("status");
		const results = document.getElementById("results");
		const maxResults = 300;
		const simplify = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
		let search = 0; // so that an older search stops when a new one is started

		// The first word that was searched for, and what is around it, marked.
		const excerpt = (text, words) => {
			const span = document.createElement("span");
			const plain = simplify(text);
			const at = words.map((word) => plain.indexOf(word)).filter((i) => i >= 0).sort((a, b) => a - b)[0] || 0;
			// letters with accents can be written in more than one way, in which case positions don't match
			const exact = plain.length === text.length;
			const start = exact ? Math.max(0, at - 80) : 0;
			const part = text.slice(start, start + 260);
			const plainPart = simplify(part);
			span.append(start > 0 ? "\u2026" : "");
			let done = 0;
			while (plainPart.length === part.length && done < part.length) {
				let first = -1, length = 0;
				for (const word of words) {
					const i = plainPart.indexOf(word, done);
					if (i >= 0 && (first < 0 || i < first)) {
						first = i;
						length = word.length;
					}
				}
				if (first < 0) {
					break;
				}
				const mark = document.createElement("mark");
				mark.textContent = part.slice(first, first + length);
				span.append(part.slice(done, first), mark);
				done = first + length;
			}
			span.append(part.slice(done), start + 260 < text.length ? "\u2026" : "");
			return span;
		};

		form.addEventListener("submit", (event) => {
			event.preventDefault();
			const words = simplify(query.value).split(/\s+/).filter(Boolean);
			if (!words.length) {
				return;
			}
			const thisSearch = ++search;
			let found = 0;
			results.replaceChildren();
			status.textContent = "Searching\u2026";

			const finish = () => {
				status.textContent = found === 0 ? "Nothing was found. Try fewer or shorter words."
					: found > maxResults ? "Found " + found.toLocaleString("en-US") + ". The first " + maxResults + " are shown; add another word to find fewer."
						: "Found " + found.toLocaleString("en-US") + ".";
			};
			const look = (entries) => {
				for (const entry of entries) {
					const text = simplify([entry.t, entry.d, entry.x].filter(Boolean).join(" "));
					if (!words.every((word) => text.includes(word)) || ++found > maxResults) {
						continue;
					}
					const item = document.createElement("li");
					const link = document.createElement("a");
					link.href = entry.p;
					const title = document.createElement("strong");
					title.textContent = entry.k + (entry.t ? ": " + entry.t : "");
					link.append(title);
					if (entry.d) {
						const date = document.createElement("span");
						date.textContent = entry.d;
						link.append(date);
					}
					if (entry.x) {
						link.append(excerpt(entry.x, words));
					}
					item.append(link);
					results.append(item);
				}
			};
			const load = (number) => {
				if (thisSearch !== search) {
					return;
				}
				if (number > files) {
					finish();
					return;
				}
				window.archiveSearch = (entries) => {
					if (thisSearch === search) {
						look(entries);
					}
				};
				const script = document.createElement("script");
				script.src = "search/" + number + ".js";
				script.onload = script.onerror = (loaded) => {
					script.remove();
					if (loaded.type === "error") {
						status.textContent = "Part of this archive could not be read, so searching did not work.";
						return;
					}
					load(number + 1);
				};
				document.head.append(script);
			};
			load(1);
		});
	}
})();
