(function () {
  'use strict';

  var form = document.getElementById('signup');
  if (!form) return;
  var button = form.querySelector('button[type="submit"]');
  var errorEl = document.getElementById('form-error');
  var emailInput = form.querySelector('input[name="EMAIL"]');
  var consent = form.querySelector('input[type="checkbox"]');
  var readyLabel = button.textContent;
  var trap = form.querySelector('[name="email_address_check"]');
  var help = document.getElementById('signup-help');
  var organisation = document.getElementById('organisation');
  var active = null;
  var attempt = 0;
  // Only compare a few exact, common spelling slips. A suggestion is never a
  // correction until the reader chooses it. Keep the mailbox out of the URL.
  var likelyDomains = {
    'gmail.org': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cmo': 'gmail.com',
    'gamil.com': 'gmail.com', 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com',
    'gmal.com': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmaill.com': 'gmail.com',
    'hotmail.con': 'hotmail.com', 'outlook.con': 'outlook.com', 'yahoo.con': 'yahoo.com'
  };
  var review = document.getElementById('email-review');
  var reviewText = document.getElementById('email-question');
  var correct = document.getElementById('email-correct');
  var keep = document.getElementById('email-keep');
  var keptEmail = '';
  var displayedEmail = '';

  function suggestion(value) {
    var domain = value.slice(value.lastIndexOf('@') + 1).toLowerCase();
    return Object.prototype.hasOwnProperty.call(likelyDomains, domain) ? likelyDomains[domain] : '';
  }
  function needsReview() {
    if (!review || !correct || !keep || !reviewText) return false;
    var address = emailInput.value.trim();
    var fix = suggestion(address);
    if (!fix || address === keptEmail || !emailInput.validity.valid) {
      review.hidden = true;
      reviewText.textContent = '';
      displayedEmail = '';
      return false;
    }
    // WebKit can fire change between a tap starting and the click. Keep the
    // button and its text in place under the reader's finger.
    if (displayedEmail === address && !review.hidden) return true;
    displayedEmail = address;
    var typed = address.slice(address.lastIndexOf('@') + 1);
    review.hidden = false;
    reviewText.textContent = 'Did you mean @' + fix + '?';
    correct.textContent = 'Use @' + fix;
    keep.textContent = 'Keep @' + typed;
    return true;
  }
  function chooseDomain(change) {
    if (active) return;
    var address = emailInput.value.trim();
    // Autofill or another edit may have changed the address since the prompt.
    if (address !== displayedEmail || !suggestion(address)) {
      needsReview();
      emailInput.focus();
      return;
    }
    if (change) {
      emailInput.value = address.slice(0, address.lastIndexOf('@') + 1) + suggestion(address);
      keptEmail = '';
    } else {
      keptEmail = address;
    }
    needsReview();
    errorEl.textContent = '';
    if (!emailInput.checkValidity()) { emailInput.reportValidity(); return; }
    (consent.checked ? button : consent).focus();
  }
  if (review && correct && keep) {
    emailInput.addEventListener('input', function () {
      if (emailInput.value.trim() !== keptEmail) keptEmail = '';
      needsReview();
    });
    emailInput.addEventListener('change', needsReview);
    correct.addEventListener('click', function () { chooseDomain(true); });
    keep.addEventListener('click', function () { chooseDomain(false); });
    needsReview();
  }
  function sameRequest(run) {
    return emailInput.value.trim() === run.address && consent.checked;
  }

  if (trap) trap.readOnly = true;
  var consentText = 'Please tick the box to agree before signing up.';
  var failText = 'Your signup was not accepted. Please try again, or email nzfundinglist@gmail.com for help.';
  var transportText = "We couldn't confirm your signup. Check your inbox and spam folder first. If no email arrives, try again.";

  var checkEl = document.getElementById('signup-check');
  var checkText = "We couldn't finish the spam check. Try again, or use the help link below.";
  var verifyScript;

  function clearCheck(run) {
    if (run.widget !== undefined && window.turnstile) {
      try { window.turnstile.remove(run.widget); } catch (ignore) {}
    }
    if (checkEl) checkEl.textContent = '';
    if (run.fields) run.fields.forEach(function (field) { field.remove(); });
  }

  // Load Turnstile only after a reader submits the validated form. It is
  // normally unobtrusive. Managed mode can offer an accessible checkbox.
  function verify(run) {
    var region = form.getAttribute('data-region');
    var key = form.getAttribute('data-sitekey');
    button.textContent = 'Checking your signup...';
    function pending() { return active === run && !run.verified; }
    function failed() {
      if (pending()) showError(checkText);
      return true;
    }
    function ready(token) {
      if (!pending()) return;
      if (!token || !sameRequest(run) || !checkTrap()) return failed();
      run.verified = true;
      window.clearTimeout(run.timer);
      // Both transport paths must carry the same single-use check. A blocked
      // POST must never generate another token or change the chosen edition.
      run.fields = [];
      var entries = [['cf-turnstile-response', token], ['consent', 'yes']];
      if (run.checkedDomain) entries.push(['checked_domain', run.checkedDomain]);
      entries.forEach(function (pair) {
        var field = document.createElement('input');
        field.type = 'hidden';
        field.name = pair[0];
        field.value = pair[1];
        form.appendChild(field);
        run.fields.push(field);
      });
      send(run);
    }
    function draw() {
      if (!pending()) return;
      try {
        run.widget = window.turnstile.render(checkEl, {
          sitekey: key,
          action: 'join-' + region,
          appearance: 'interaction-only',
          size: form.clientWidth < 310 ? 'compact' : 'flexible',
          theme: 'light',
          retry: 'never',
          'response-field': false,
          callback: ready,
          'before-interactive-callback': function () {
            if (!pending()) return;
            window.clearTimeout(run.timer);
            run.timer = window.setTimeout(failed, 120000);
            button.textContent = 'Complete the check above';
            checkEl.scrollIntoView({ block: 'nearest' });
          },
          'error-callback': failed,
          'expired-callback': failed,
          'timeout-callback': failed,
          'unsupported-callback': failed
        });
      } catch (error) { failed(); }
    }
    if (!checkEl || !key || !region) return failed();
    run.timer = window.setTimeout(failed, 30000);
    if (window.turnstile && typeof window.turnstile.render === 'function') return draw();
    if (verifyScript) verifyScript.remove();
    var script = verifyScript = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onerror = failed;
    script.onload = function () {
      if (!pending()) return;
      // This script is asynchronous. Its load event is the ready signal.
      // turnstile.ready() is unsupported when api.js was loaded async.
      if (!window.turnstile || typeof window.turnstile.render !== 'function') return failed();
      draw();
    };
    document.head.appendChild(script);
  }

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

  function reset() {
    var previous = active;
    active = null;
    if (previous) {
      window.clearTimeout(previous.timer);
      if (previous.controller) previous.controller.abort();
      if (previous.frame) previous.frame.remove();
      clearCheck(previous);
    }
    emailInput.readOnly = false;
    if (organisation) organisation.readOnly = false;
    consent.disabled = false;
    button.disabled = false;
    button.textContent = readyLabel;
    form.removeAttribute('aria-busy');
  }

  function showError(message) {
    reset();
    errorEl.textContent = message;
    if (help) help.hidden = false;
    button.textContent = 'Try again';
    button.focus();
  }

  // A phone or extension may fill the off-screen field despite autocomplete="off".
  // Never send that as a successful signup. Keep the server-side spam check intact.
  function checkTrap() {
    if (!trap || !trap.value) return true;
    trap.value = '';
    showError("We couldn't submit the form. Check your email address above and tap Try again.");
    return false;
  }

  // Keep a blocked native POST from replacing the page or stranding the button.
  // Only a redirect to this edition's own thank-you page counts as success.
  function nativeSubmit(run) {
    if (active !== run || run.frame) return;
    window.clearTimeout(run.timer);
    if (run.controller) run.controller.abort();
    if (!checkTrap()) return;
    if (!sameRequest(run)) return showError('Your email or consent changed. Please check and try again.');
    if (!form.action || form.method.toLowerCase() !== 'post') return showError(transportText);
    button.textContent = 'Still trying...';
    var frame = run.frame = document.createElement('iframe');
    frame.name = 'signup_result_' + (++attempt);
    frame.hidden = true;
    frame.title = 'Signup response';
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.onload = function () {
      if (active !== run) return;
      try {
        var result = frame.contentWindow.location;
        if (result.href === 'about:blank') return;
        if (result.origin === window.location.origin &&
            result.pathname === new URL('thank-you.html', window.location.href).pathname &&
            frame.contentDocument.querySelector('a.share')) {
          complete(run);
          return;
        }
      } catch (err) { /* A cross-origin error page is not confirmation. */ }
      showError(transportText);
    };
    run.timer = window.setTimeout(function () {
      if (active === run) showError(transportText);
    }, 8000);
    try {
      document.body.appendChild(frame);
      form.target = frame.name;
      form.submit();
    } catch (err) {
      showError(transportText);
    } finally {
      form.removeAttribute('target');
    }
  }

  function complete(run) {
    if (active !== run) return;
    window.clearTimeout(run.timer);
    clearCheck(run);
    window.location.assign('thank-you.html');
  }

  window.addEventListener('pageshow', function (event) {
    if (event.persisted) { reset(); keptEmail = ''; needsReview(); }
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
    event.preventDefault();
    if (active) return;
    if (help) help.hidden = true;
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

    if (!checkTrap()) return;
    if (needsReview()) {
      correct.focus();
      return;
    }
    var address = emailInput.value.trim();
    var confirmedDomain = address === keptEmail ? address.split('@')[1].toLowerCase() : '';
    var run = active = { frame: null, controller: null, timer: null, address: address, checkedDomain: confirmedDomain };
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    emailInput.readOnly = true;
    if (organisation) {
      organisation.value = organisation.value.trim();
      if (organisation.value) organisation.name = 'ORGANISATION';
      else organisation.removeAttribute('name');
      organisation.readOnly = true;
    }
    consent.disabled = true;
    verify(run);
  });

  function send(run) {
    button.textContent = 'Signing you up...';
    function fallback() { nativeSubmit(run); }
    run.timer = window.setTimeout(fallback, 8000);
    if (!window.fetch || !window.URLSearchParams) return fallback();
    if (typeof AbortController === 'function') run.controller = new AbortController();
    var params = new URLSearchParams();
    Array.prototype.forEach.call(form.elements, function (el) {
      if (['EMAIL', 'ORGANISATION', 'email_address_check', 'locale', 'cf-turnstile-response', 'consent', 'checked_domain'].indexOf(el.name) === -1) return;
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
    if (run.controller) fetchOptions.signal = run.controller.signal;

    try {
      fetch(endpoint, fetchOptions).then(function (response) {
        if (active !== run || run.frame) return;
        return response.json().then(function (data) {
          if (active !== run || run.frame) return;
          if (response.ok && data && data.success === true) return complete(run);
          if (data && data.success === false) return showError(brevoMessage(data) || failText);
          fallback();
        });
      }).catch(fallback);
    } catch (err) {
      fallback();
    }
  }
})();

(function () {
  var el = document.getElementById('join-count');
  if (!el) return;
  var region = el.getAttribute('data-region');
  // The page says which edition it is, so a new region needs no change here.
  var label = el.getAttribute('data-label');
  if (!region || !label) return;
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
  if (!region || !/^[a-z]+(-[a-z]+)*$/.test(region)) return;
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

  // Date and clock in the funder's time zone, independent of the device locale.
  function nowNz() {
    try {
      var parts = new Intl.DateTimeFormat('en-NZ', {
        timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(new Date());
      var d = {};
      parts.forEach(function (part) { d[part.type] = part.value; });
      var date = d.year + '-' + d.month + '-' + d.day;
      var minute = (Number(d.hour) % 24) * 60 + Number(d.minute);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && isFinite(minute)) return { date: date, minute: minute };
    } catch (err) { /* Hide time-sensitive previews if the local date cannot be checked. */ }
    return null;
  }

  function hasClosed(item, now) {
    if (!item.closes_iso) return false;
    if (!now || typeof item.closes_iso !== 'string') return true;
    var iso = item.closes_iso.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return true;
    var date = new Date(iso + 'T00:00:00Z');
    if (!isFinite(date.getTime()) || date.toISOString().slice(0,10) !== iso) return true;
    if (iso !== now.date) return iso < now.date;
    // The printed deadline may specify a time, such as 5pm or 11.59pm.
    var time = /^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)\b/i.exec(item.closes.trim());
    if (!time) return /^midday\b/i.test(item.closes.trim()) && now.minute >= 720;
    var hour = Number(time[1]), minute = Number(time[2] || 0);
    if (!hour || hour > 12 || minute > 59) return true;
    return now.minute >= (hour % 12 + (time[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + minute;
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
    var today = nowNz();
    var visible = [];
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
      visible.push({ node: p, item: item });
      shown += 1;
    });
    if (!shown) {
      readyHide();
      return;
    }
    section.removeAttribute('hidden');
    section.setAttribute('data-ready', '1');
    // Recheck an open tab and a page restored from the browser's back cache.
    // Remove only expired rows so keyboard focus on the others is preserved.
    function refresh() {
      clearTimeout(timer);
      var now = nowNz();
      visible = visible.filter(function (row) {
        if (!hasClosed(row.item, now)) return true;
        row.node.remove();
        return false;
      });
      if (!visible.length) {
        readyHide();
        document.removeEventListener('visibilitychange', refresh);
        window.removeEventListener('pageshow', refresh);
      } else if (!document.hidden) {
        timer = setTimeout(refresh, 60000 - Date.now() % 60000 + 40);
      }
    }
    var timer;
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    refresh();
  }).catch(function () {
    readyHide();
  });
})();
