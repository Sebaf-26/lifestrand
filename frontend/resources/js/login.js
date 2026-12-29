// This page is sent in place of any other until the password is entered,
// so reloading is enough to get to the one that was asked for.
document.querySelector('#login').addEventListener('submit', async e => {
	e.preventDefault();
	const error = document.querySelector('#login-error');
	const field = document.querySelector('#password');
	const button = document.querySelector('#login button');
	error.innerText = "";
	button.disabled = true;
	try {
		const response = await fetch('/api/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ password: field.value })
		});
		const result = await response.json();
		if (result.ok) {
			window.location.reload();
			return;
		}
		error.innerText = result.reason || result.message || "Could not log in";
	} catch {
		error.innerText = "Lifestrand is not responding";
	}
	button.disabled = false;
	field.select();
});
