const form = document.getElementById('form');
const error = document.getElementById('error');

window.settings.get().then((s) => {
  form.clientId.value = s.clientId;
  form.plaidEnv.value = s.plaidEnv;
  form.redirectUri.value = s.redirectUri;
  if (s.hasSecret) form.plaidSecret.placeholder = 'Saved (leave blank to keep)';
  if (s.first) {
    document.getElementById('title').textContent = 'Welcome to My Budget';
    document.getElementById('password-label').textContent = 'Choose a password (12+ characters)';
    form.password.required = form.confirm.required = true;
  }
});

form.onsubmit = async (event) => {
  event.preventDefault();
  error.textContent = '';
  error.textContent = (await window.settings.save(Object.fromEntries(new FormData(form)))) ?? '';
};
