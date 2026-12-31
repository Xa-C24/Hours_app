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
        toggle.dataset.passwordVisible = String(visible);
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

  const initLoginTabs = () => {
    const group = document.querySelector("[data-login-tabs]");
    if (!group || group.dataset.bound === "true") return;
    const tabs = Array.from(group.querySelectorAll("[data-login-tab]"));
    const panels = Array.from(document.querySelectorAll("[data-login-panel]"));
    if (!tabs.length || tabs.some(tab => !panels.some(panel => panel.id === tab.getAttribute("aria-controls")))) return;
    group.dataset.bound = "true";
    const activate = (tab, focus = false) => {
      tabs.forEach(item => {
        const active = item === tab;
        item.setAttribute("aria-selected", String(active));
        item.tabIndex = active ? 0 : -1;
      });
      panels.forEach(panel => { panel.hidden = panel.id !== tab.getAttribute("aria-controls"); });
      if (focus) tab.focus();
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activate(tab));
      tab.addEventListener("keydown", event => {
        const target = event.key === "ArrowRight" ? tabs[(index + 1) % tabs.length]
          : event.key === "ArrowLeft" ? tabs[(index + tabs.length - 1) % tabs.length]
          : event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1) : null;
        if (!target) return;
        event.preventDefault();
        activate(target, true);
      });
    });
    activate(tabs.find(tab => tab.dataset.loginTab === "login") || tabs[0]);
  };

  const init = () => {
    initPasswordVisibility();
    initSubmitStates();
    initLoginTabs();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
