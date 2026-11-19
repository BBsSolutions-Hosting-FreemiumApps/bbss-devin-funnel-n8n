const form = document.querySelector('#lead-form');
const button = document.querySelector('#submit');
const status = document.querySelector('#status');

function showStatus(message, kind) {
  status.textContent = message;
  status.dataset.kind = kind;
}

form.addEventListener('input', ({ target }) => {
  target.removeAttribute('aria-invalid');
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  const values = Object.fromEntries(new FormData(form));
  const url = values.website.trim();
  values.website = /^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `https://${url}`;
  for (const control of form.querySelectorAll('[aria-invalid]')) control.removeAttribute('aria-invalid');
  button.disabled = true;
  button.firstChild.textContent = 'Bezig met versturen ';
  showStatus('', '');

  try {
    const response = await fetch('/api/intake', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
    });
    const data = await response.json();
    if (response.status === 202 && data.accepted === true) {
      form.reset();
      form.hidden = true;
      document.querySelector('.intake-copy').hidden = true;
      showStatus('Bedankt! Je intake is ontvangen. We nemen contact met je op over een aanpak die bij je past.', 'success');
      status.focus();
      return;
    }
    if (data.errors) {
      for (const name of Object.keys(data.errors)) form.elements.namedItem(name)?.setAttribute('aria-invalid', 'true');
      showStatus(Object.values(data.errors).filter((message, i, all) => all.indexOf(message) === i).join(' '), 'error');
      form.querySelector('[aria-invalid="true"]')?.focus();
    } else {
      showStatus(response.status === 429
        ? 'Te veel aanvragen in korte tijd. Probeer het over enkele minuten opnieuw.'
        : 'We konden de ontvangst van je intake niet bevestigen. Probeer het later opnieuw.', 'error');
    }
  } catch {
    showStatus('We konden de ontvangst van je intake niet bevestigen. Probeer het later opnieuw.', 'error');
  } finally {
    button.disabled = false;
    button.firstChild.textContent = 'Verstuur mijn intake ';
  }
});
