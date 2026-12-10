(() => {
  const initPasswordVisibility = () => {
    document.querySelectorAll("[data-password-toggle]").forEach((toggle) => {
      const field = toggle.closest(".password-field");
      const input = field?.querySelector("[data-password-input]");
      if (!input || toggle.dataset.authUiBound === "true") return;
      toggle.dataset.authUiBound = "true";
      toggle.addEventListener("click", () => {
        const visible = input.type === "password";
        input.type = visible ? "text" : "password";
        toggle.setAttribute("aria-label", visible ? "Masquer le mot de passe" : "Afficher le mot de passe");
        toggle.title = visible ? "Masquer le mot de passe" : "Afficher le mot de passe";
      });
    });
  };

  const initSubmitStates = () => {
    document.querySelectorAll("form[data-auth-form]").forEach((form) => {
      if (form.dataset.authUiBound === "true") return;
      form.dataset.authUiBound = "true";
      form.addEventListener("submit", (event) => {
        if (!form.reportValidity()) {
          event.preventDefault();
          return;
        }
        const button = event.submitter || form.querySelector("[data-auth-submit]");
        if (!button || button.disabled) {
          event.preventDefault();
          return;
        }
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
        const label = button.querySelector("[data-auth-submit-label]");
        if (label) label.textContent = button.dataset.loadingLabel || "En cours…";
      });
    });
  };

  const init = () => {
    initPasswordVisibility();
    initSubmitStates();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
