/* Rangoo: parent newsletter signup. The browser posts straight to MailerLite; the site stores nothing and has no endpoint for it.
   Spam: a hidden honeypot field and a minimum time on the page (MailerLite's double opt-in handles the rest). */
(function () {
  'use strict';
  var ACTION = 'https://assets.mailerlite.com/jsonp/2885279/forms/207694592766641228/subscribe';
  var MIN_MS = 2500;
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  document.querySelectorAll('form.signup-form').forEach(function (form) {
    var started = Date.now();
    var email = form.querySelector('input[name="email"]');
    var country = form.querySelector('select[name="country"]');
    var trap = form.querySelector('input[name="website"]');
    var err = form.querySelector('.su-err');
    var ok = form.parentNode.querySelector('.su-ok');
    form.hidden = false; // without JavaScript the form could not send, so it stays hidden

    function clear() { err.textContent = ''; email.removeAttribute('aria-invalid'); }
    email.addEventListener('input', clear);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = email.value.trim();
      if (!EMAIL.test(value)) {
        err.textContent = 'Enter a valid email';
        email.setAttribute('aria-invalid', 'true');
        email.focus();
        return;
      }
      clear();
      // A filled honeypot or a too-quick submit is a bot: show the same message, send nothing.
      var bot = (trap && trap.value) || Date.now() - started < MIN_MS;
      if (!bot) {
        try {
          var body = new URLSearchParams();
          body.set('fields[email]', value);
          body.set('fields[country]', country.value);
          body.set('ml-submit', '1');
          body.set('anticsrf', 'true');
          fetch(ACTION, { method: 'POST', mode: 'no-cors', credentials: 'omit', body: body }).catch(function () {});
          if (window.rangooEvent) window.rangooEvent('newsletter_signup'); // the type only, never the email
        } catch (x) { /* the message below is optimistic by design */ }
      }
      form.hidden = true;
      ok.textContent = 'Almost there — check your email to confirm your subscription.';
    });
  });
})();
