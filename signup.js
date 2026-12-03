(function () {
  'use strict';

  var form = document.getElementById('signup');
  if (!form) return;
  var button = form.querySelector('button[type="submit"]');
  var errorEl = document.getElementById('form-error');
  var emailInput = form.querySelector('input[name="EMAIL"]');
  var consent = form.querySelector('input[type="checkbox"]');
  var readyLabel = button.textContent;
  var pending = false;
  var consentText = 'Please tick the box to agree before signing up.';
  var failText = 'Your signup was not accepted. Please try again, or email nzfundinglist@gmail.com for help.';
  var transportText = "Sorry, your signup didn't go through. Please try again, or open nzgrants.org in Safari or Chrome. If it still fails, email nzfundinglist@gmail.com.";

  function brevoMessage(data) {
    var errors = data && data.errors;
    if (typeof errors === 'string') return errors;
    if (!errors || typeof errors !== 'object') return '';
    var parts = [];
    Object.keys(errors).forEach(function (key) {
      var value = errors[key];
      if (typeof value === 'string' && value) parts.push(value);
      else if (Array.isArray(value)) {
        value.forEach(function (item) {
          if (typeof item === 'string' && item) parts.push(item);
        });
      }
    });
    return parts.join(' ');
  }

  function showError(message) {
    pending = false;
    button.disabled = false;
    button.textContent = readyLabel;
    form.removeAttribute('aria-busy');
    errorEl.textContent = message;
  }

  // Blank organisation is not a named control, so the POST body stays EMAIL, the honeypot and locale.
  function prepareOrganisation() {
    var org = document.getElementById('organisation');
    if (!org) return;
    var value = org.value.trim();
    org.value = value;
    if (value === '') org.removeAttribute('name');
    else org.setAttribute('name', 'ORGANISATION');
  }

  // HTMLFormElement.submit() does not fire submit, so the fetch handler cannot run again.
  function nativeSubmit() {
    if (form.getAttribute('data-native-submit') === '1') return;
    if (!form.action || String(form.method).toLowerCase() !== 'post') {
      showError(transportText);
      return;
    }
    prepareOrganisation();
    form.setAttribute('data-native-submit', '1');
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      form.submit();
    } catch (err) {
      form.removeAttribute('data-native-submit');
      showError(transportText);
    }
  }

  // Coming back with the browser's Back button can restore the page mid-signup. Put the form back to ready.
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    pending = false;
    button.disabled = false;
    button.textContent = readyLabel;
    form.removeAttribute('aria-busy');
    form.removeAttribute('data-native-submit');
  });

  consent.addEventListener('change', function () {
    if (consent.checked && errorEl.textContent === consentText) errorEl.textContent = '';
  });

  // The checkbox is required, so an ordinary click never fires submit while it is unticked.
  button.addEventListener('click', function (event) {
    if (consent.checked) return;
    event.preventDefault();
    errorEl.textContent = consentText;
    consent.focus();
  });

  form.addEventListener('submit', function (event) {
    if (form.getAttribute('data-native-submit') === '1') return;
    event.preventDefault();
    if (pending) return;
    errorEl.textContent = '';
    if (!consent.checked) {
      errorEl.textContent = consentText;
      consent.focus();
      return;
    }
    if (!emailInput.checkValidity()) {
      emailInput.reportValidity();
      return;
    }

    pending = true;
    button.disabled = true;
    button.textContent = 'Signing you up...';
    form.setAttribute('aria-busy', 'true');
    var settled = false;
    // Some iOS in-app browsers abort or stall a cross-origin fetch, especially with AbortSignal.
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer;

    function fallback() {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (controller) {
        try { controller.abort(); } catch (ignore) {}
      }
      nativeSubmit();
    }

    timer = window.setTimeout(fallback, 15000);

    prepareOrganisation();
    var params = new URLSearchParams();
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.type === 'checkbox' || el.type === 'submit' || el.type === 'button') return;
      if (el.name === 'ORGANISATION' && el.value === '') return;
      params.append(el.name, el.value);
    });
    // Leave Content-Type to URLSearchParams so this stays a simple CORS request (no preflight).
    var endpoint = form.action + (form.action.indexOf('?') === -1 ? '?' : '&') + 'isAjax=1';
    var fetchOptions = {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Accept': 'application/json' },
      body: params
    };
    if (controller) fetchOptions.signal = controller.signal;

    fetch(endpoint, fetchOptions).then(function (response) {
      if (settled) return;
      return response.text().then(function (text) {
        if (settled) return;
        var data;
        try {
          data = JSON.parse(text);
        } catch (err) {
          fallback();
          return;
        }
        if (settled) return;
        if (response.ok && data && data.success === true) {
          settled = true;
          window.clearTimeout(timer);
          window.location.assign('thank-you.html');
          return;
        }
        if (data && data.success === false) {
          settled = true;
          window.clearTimeout(timer);
          showError(brevoMessage(data) || failText);
          return;
        }
        fallback();
      });
    }).catch(function () {
      fallback();
    });
  });
})();

(function () {
  var el = document.getElementById('join-count');
  if (!el) return;
  var region = el.getAttribute('data-region');
  var names = {
    taranaki: 'Taranaki Funding',
    whanganui: 'Whanganui Funding',
    manawatu: 'Manawatū Funding',
    horowhenua: 'Horowhenua Funding'
  };
  var label = names[region];
  if (!label) return;
  function ready() {
    el.setAttribute('data-ready', '1');
  }
  fetch('https://nzgrants-counts.nakiwreckremoval.workers.dev/', {
    method: 'GET',
    mode: 'cors',
    credentials: 'omit'
  }).then(function (response) {
    if (!response.ok) return null;
    return response.json();
  }).then(function (data) {
    var count = data && data[region];
    // Below 20 the number puts people off more than it reassures them, so it stays hidden.
    if (typeof count !== 'number' || count < 20 || count !== Math.floor(count)) {
      ready();
      return;
    }
    el.textContent = count + ' people have joined ' + label + ' so far';
    el.removeAttribute('hidden');
    ready();
  }).catch(function () {
    ready();
  });
})();

(function () {
  var section = document.getElementById('taste');
  if (!section) return;
  var region = section.getAttribute('data-region');
  if (!region || !/^(taranaki|whanganui|manawatu|horowhenua)$/.test(region)) return;
  var list = document.getElementById('taste-list');
  if (!list) return;

  function readyHide() {
    section.setAttribute('hidden', '');
    section.setAttribute('data-ready', '1');
  }

  function isSafeUrl(value) {
    if (typeof value !== 'string') return false;
    var trimmed = value.trim();
    if (!/^https:\/\//i.test(trimmed)) return false;
    try {
      var parsed = new URL(trimmed);
      return parsed.protocol === 'https:';
    } catch (err) {
      return false;
    }
  }

  // Today's date in New Zealand as YYYY-MM-DD, or '' if the browser cannot work it out.
  function todayNz() {
    try {
      var value = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
    } catch (err) {
      return '';
    }
  }

  // An item with a closes_iso date (YYYY-MM-DD) stops showing the day after it closes.
  function hasClosed(item, today) {
    if (!today || typeof item.closes_iso !== 'string') return false;
    var iso = item.closes_iso.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso < today;
  }

  function isDateCloses(value) {
    // Only prefix "Closes " when the field is a date or time, not "Open all year".
    return /^(end of\b|midnight\b|midday\b|\d{1,2}([:.]\d{2})?\s?(am|pm)\b|\d{1,2}(st|nd|rd|th)?\b|(mon|tue|wed|thu|fri|sat|sun)\b|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b)/i.test(value);
  }

  function formatCloses(closes) {
    if (/^closes\b/i.test(closes)) return closes + ':';
    if (isDateCloses(closes)) return 'Closes ' + closes + ':';
    return closes + ':';
  }

  fetch('/data/taste-' + region + '.json', {
    method: 'GET',
    credentials: 'omit'
  }).then(function (response) {
    if (!response.ok) return null;
    return response.json();
  }).then(function (data) {
    var items = Array.isArray(data) ? data : null;
    if (!items || !items.length) {
      readyHide();
      return;
    }
    list.textContent = '';
    var shown = 0;
    var today = todayNz();
    items.forEach(function (item) {
      if (!item || typeof item.title !== 'string' || typeof item.closes !== 'string' || typeof item.url !== 'string') return;
      if (hasClosed(item, today)) return;
      var title = item.title.trim();
      var closes = item.closes.trim();
      var url = item.url.trim();
      if (!title || !closes || !isSafeUrl(url)) return;
      var p = document.createElement('p');
      var bold = document.createElement('b');
      bold.textContent = formatCloses(closes);
      p.appendChild(bold);
      p.appendChild(document.createTextNode(' '));
      var link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      link.textContent = title;
      p.appendChild(link);
      list.appendChild(p);
      shown += 1;
    });
    if (!shown) {
      readyHide();
      return;
    }
    section.removeAttribute('hidden');
    section.setAttribute('data-ready', '1');
  }).catch(function () {
    readyHide();
  });
})();
