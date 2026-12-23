(() => {
  'use strict';
  const share = document.querySelector('[data-share]');
  const copy = document.querySelector('[data-copy]');
  const link = document.querySelector('[data-public]');
  const status = document.querySelector('#status');
  if (!share || !copy || !link || !status) return;
  const url = link.href;
  function manual() {
    link.hidden = false;
    link.focus();
    status.textContent = 'Select the link above and copy its address.';
  }
  if (typeof navigator.share === 'function') {
    share.hidden = false;
    share.addEventListener('click', async () => {
      status.textContent = '';
      try {
        await navigator.share({title: 'NZ Grants', text: 'Find local grant deadlines in one free weekly email.', url});
      } catch (error) {
        if (error.name !== 'AbortError') manual();
      }
    });
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    link.hidden = true;
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      status.textContent = '';
      try {
        await navigator.clipboard.writeText(url);
        status.textContent = 'Signup link copied.';
      } catch { manual(); }
    });
  }
})();
