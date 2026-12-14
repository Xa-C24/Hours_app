(() => {
  const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
  function getMotionMode() {
    const mode = document.documentElement.getAttribute("data-animations");
    if (mode === "off") return "off";
    return mode === "reduced" || motionPreference.matches ? "reduced" : "subtle";
  }
  function refreshMotion() {
    const mode = getMotionMode();
    document.documentElement.setAttribute("data-motion", mode);
    if (mode !== "subtle") {
      document.querySelectorAll(".ripple-dot").forEach((dot) => dot.remove());
      document.querySelectorAll(".is-pressed").forEach((element) => element.classList.remove("is-pressed"));
      document.querySelectorAll(".login-card-premium, .page-header-premium, .premium-surface, .premium-mini-card").forEach((element) => {
        ["--pointer-x", "--pointer-y", "--tilt-x", "--tilt-y"].forEach((key) => element.style.removeProperty(key));
      });
    }
  }
  window.hoursMotion = {
    getMode: getMotionMode,
    allowsEffects: () => getMotionMode() === "subtle",
    scrollBehavior: () => getMotionMode() === "subtle" ? "smooth" : "instant",
    refresh: refreshMotion,
  };
  motionPreference.addEventListener?.("change", refreshMotion);
  refreshMotion();
  const THEME_KEY = "hours_theme";
  const STYLE_KEY = "hours_style";
  const ENTRY_FORM_COLLAPSED_KEY = "hours_entry_form_collapsed";
  const PAY_PERIOD_COLLAPSED_KEY = "hours_pay_period_collapsed";
  const WEEK_ROWS_COLLAPSED_BY_MONTH_KEY = "hours_week_rows_collapsed_by_month";
  const DAY_FILTER_BY_MONTH_KEY = "hours_day_filter_by_month";
  const THEMES = [
    "light",
    "dark",
    "deep-ocean-blue",
    "light-blue",
    "orange-sunset",
    "forest-green",
    "light-green",
    "bordeaux-night",
    "lavender-mist",
    "obsidian-gold",    "robot",
  ];
  const STYLES = ["premium", "robot", "retro", "medieval", "liquid-luxury"];
  const THEME_DESCRIPTIONS = {
    light: "Ivoire : des tons crème et dorés, chaleureux et sobres.",
    dark: "Nuit graphite : des tons gris et bleutés, pour une ambiance sombre.",
    "deep-ocean-blue": "Bleu minuit : des bleus profonds et des touches cyan.",
    "light-blue": "Brume bleue : une palette bleue douce et fraîche.",
    "orange-sunset": "Sable cuivre : des tons orangés et cuivrés, plus chaleureux.",
    "forest-green": "Sauge profonde : des verts soutenus, pour une ambiance végétale.",
    "light-green": "Celadon : des verts doux et des touches lumineuses.",
    "bordeaux-night": "Bordeaux nuit : des rouges profonds et des touches rosées.",
    "lavender-mist": "Lavande brume : des violets doux et des nuances roses.",
    "obsidian-gold": "Obsidienne or : des fonds sombres et des touches dorées.",
    robot: "Robot : la palette futuriste historique.",
  };
  const STYLE_DESCRIPTIONS = {
    medieval: "Moyen Âge : un registre de château, avec parchemin, bois sculpté, bronze et sceaux bordeaux.",
    premium: "Premium : une présentation sobre, avec des formes arrondies.",
    robot: "Robot : des polices futuristes, des panneaux sombres et des effets lumineux.",
    retro: "SEGA : des polices pixel, des reliefs arcade et des fonds sombres teintés par le thème.",
    "liquid-luxury": "Liquid Luxury : des surfaces satinées, des reflets métalliques et des commandes sculptées, adaptés à la palette active.",
  };

  function syncAppearanceDescriptions() {
    const root = document.documentElement;
    document.querySelectorAll("[data-appearance-theme-description]").forEach((element) => {
      element.textContent = THEME_DESCRIPTIONS[root.getAttribute("data-theme")] || THEME_DESCRIPTIONS.light;
    });
    document.querySelectorAll("[data-appearance-style-description]").forEach((element) => {
      element.textContent = STYLE_DESCRIPTIONS[root.getAttribute("data-style")] || STYLE_DESCRIPTIONS.premium;
    });
  }

  function normalizeTheme(theme) {
    if (window.hoursFreeThemes && !window.hoursFreeThemes.includes(theme)) return window.hoursFreeThemes[0];
    if (theme === "futuristic-robot") {
      return "robot";
    }
    return THEMES.includes(theme) ? theme : "light";
  }

  function normalizeStyle(style, fallbackTheme = "light") {
    if (window.hoursFreeThemes) return "premium";
    if (STYLES.includes(style)) {
      return style;
    }
    return fallbackTheme === "robot" ? "robot" : "premium";
  }

  function applyTheme(theme, persist = true) {
    const normalizedTheme = normalizeTheme(theme);
    document.documentElement.setAttribute("data-theme", normalizedTheme);
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, normalizedTheme);
      } catch (error) {
        // Ignore storage issues (private mode, browser policies).
      }
    }
    document.querySelectorAll("[data-theme-selector]").forEach((selector) => {
      selector.value = normalizedTheme;
    });
    window.hoursSettingsStore?.refreshCustomSelects?.();
    syncAppearanceDescriptions();
  }

  function applyStyle(style, persist = true) {
    const currentTheme = normalizeTheme(
      document.documentElement.getAttribute("data-theme") || "light"
    );
    const normalizedStyle = normalizeStyle(style, currentTheme);
    document.documentElement.setAttribute("data-style", normalizedStyle);
    if (persist) {
      try {
        localStorage.setItem(STYLE_KEY, normalizedStyle);
      } catch (error) {
        // Ignore storage issues (private mode, browser policies).
      }
    }
    document.querySelectorAll("[data-style-selector]").forEach((selector) => {
      selector.value = normalizedStyle;
    });
    window.hoursSettingsStore?.refreshCustomSelects?.();
    syncAppearanceDescriptions();
  }

  function initThemeSelectors() {
    document.querySelectorAll("[data-theme-selector]").forEach((selector) => {
      selector.value = normalizeTheme(
        document.documentElement.getAttribute("data-theme") || "light"
      );
      selector.addEventListener("change", (event) => {
        applyTheme(event.target.value, true);
      });
    });
  }

  function initStyleSelectors() {
    document.querySelectorAll("[data-style-selector]").forEach((selector) => {
      selector.value = normalizeStyle(
        document.documentElement.getAttribute("data-style") || "premium",
        normalizeTheme(document.documentElement.getAttribute("data-theme") || "light")
      );
      selector.addEventListener("change", (event) => {
        applyStyle(event.target.value, true);
      });
    });
  }

  function readStoredCollapsedState() {
    try {
      return localStorage.getItem(ENTRY_FORM_COLLAPSED_KEY) === "1";
    } catch (error) {
      return false;
    }
  }

  function persistCollapsedState(collapsed) {
    try {
      localStorage.setItem(ENTRY_FORM_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch (error) {
      // Ignore storage issues (private mode, browser policies).
    }
  }

  function setEntryFormCollapsed(section, toggleButton, form, collapsed, persist = true) {
    section.classList.toggle("is-collapsed", collapsed);
    form.hidden = collapsed;
    toggleButton.setAttribute("aria-expanded", String(!collapsed));
    const toggleLabel = collapsed ? "Ouvrir la saisie" : "Replier la saisie";
    toggleButton.setAttribute("aria-label", toggleLabel);
    toggleButton.title = toggleLabel;
    if (persist) {
      persistCollapsedState(collapsed);
    }
  }

  function initEntryFormToggle() {
    const section = document.querySelector("[data-entry-card]");
    const toggleButton = document.querySelector("[data-entry-toggle]");
    const form = document.querySelector("[data-entry-form]");
    if (!section || !toggleButton || !form) {
      return;
    }

    setEntryFormCollapsed(
      section,
      toggleButton,
      form,
      readStoredCollapsedState(),
      false
    );

    toggleButton.addEventListener("click", () => {
      const isCollapsed = section.classList.contains("is-collapsed");
      setEntryFormCollapsed(section, toggleButton, form, !isCollapsed, true);
    });
  }

  function readStoredPayPeriodCollapsedState() {
    try {
      return localStorage.getItem(PAY_PERIOD_COLLAPSED_KEY) === "1";
    } catch (error) {
      return false;
    }
  }

  function persistPayPeriodCollapsedState(collapsed) {
    try {
      localStorage.setItem(PAY_PERIOD_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch (error) {
      // Ignore storage issues.
    }
  }

  function setPayPeriodCollapsed(section, toggleButton, panel, collapsed, persist = true) {
    section.classList.toggle("is-collapsed", collapsed);
    panel.hidden = collapsed;
    toggleButton.setAttribute("aria-expanded", String(!collapsed));
    const toggleLabel = collapsed ? "Ouvrir la fenêtre" : "Replier la fenêtre";
    toggleButton.setAttribute("aria-label", toggleLabel);
    toggleButton.title = toggleLabel;
    if (persist) {
      persistPayPeriodCollapsedState(collapsed);
    }
  }

  function initPayPeriodToggle() {
    const section = document.querySelector("[data-pay-period-card]");
    const toggleButton = document.querySelector("[data-pay-period-toggle]");
    const panel = document.querySelector("[data-pay-period-panel]");
    if (!section || !toggleButton || !panel) {
      return;
    }

    setPayPeriodCollapsed(
      section,
      toggleButton,
      panel,
      readStoredPayPeriodCollapsedState(),
      false
    );

    toggleButton.addEventListener("click", () => {
      const isCollapsed = section.classList.contains("is-collapsed");
      setPayPeriodCollapsed(section, toggleButton, panel, !isCollapsed, true);
    });
  }

  function readWeekRowsCollapsedStore() {
    try {
      const rawValue = localStorage.getItem(WEEK_ROWS_COLLAPSED_BY_MONTH_KEY);
      if (!rawValue) {
        return {};
      }
      const parsed = JSON.parse(rawValue);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function persistWeekRowsCollapsedStore(store) {
    try {
      localStorage.setItem(WEEK_ROWS_COLLAPSED_BY_MONTH_KEY, JSON.stringify(store));
    } catch (error) {
      // Ignore storage issues (private mode, browser policies).
    }
  }

  function readDayFilterStore() {
    try {
      const rawValue = localStorage.getItem(DAY_FILTER_BY_MONTH_KEY);
      if (!rawValue) {
        return {};
      }
      const parsed = JSON.parse(rawValue);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function persistDayFilterStore(store) {
    try {
      localStorage.setItem(DAY_FILTER_BY_MONTH_KEY, JSON.stringify(store));
    } catch (error) {
      // Ignore storage issues.
    }
  }

  function readDayFilter(month) {
    if (!month) {
      return "all";
    }
    const store = readDayFilterStore();
    return typeof store[month] === "string" && store[month] ? store[month] : "all";
  }

  function persistDayFilter(month, filterValue) {
    if (!month) {
      return;
    }
    const store = readDayFilterStore();
    if (filterValue && filterValue !== "all") {
      store[month] = filterValue;
    } else {
      delete store[month];
    }
    persistDayFilterStore(store);
  }

  function getSelectedMonth() {
    const monthInput = document.getElementById("month");
    if (monthInput && typeof monthInput.value === "string" && monthInput.value) {
      return monthInput.value;
    }
    const hiddenMonthInput = document.querySelector('input[name="selectedMonth"]');
    if (
      hiddenMonthInput &&
      typeof hiddenMonthInput.value === "string" &&
      hiddenMonthInput.value
    ) {
      return hiddenMonthInput.value;
    }
    return "";
  }

  function readCollapsedWeekIndexes(month) {
    if (!month) {
      return new Set();
    }
    const store = readWeekRowsCollapsedStore();
    const rawValue = store[month];
    const indexes = Array.isArray(rawValue)
      ? rawValue
          .map((value) => Number(value))
          .filter((value) => Number.isInteger(value) && value >= 0)
      : [];
    return new Set(indexes);
  }

  function persistCollapsedWeekIndexes(month, collapsedIndexes) {
    if (!month) {
      return;
    }
    const store = readWeekRowsCollapsedStore();
    const values = Array.from(collapsedIndexes).sort((left, right) => left - right);
    if (values.length > 0) {
      store[month] = values;
    } else {
      delete store[month];
    }
    persistWeekRowsCollapsedStore(store);
  }

  function initWeekRowsToggle() {
    const tableBody = document.querySelector("tbody");
    if (!tableBody) {
      return;
    }

    const rows = Array.from(tableBody.querySelectorAll("tr"));
    if (!rows.some((row) => row.classList.contains("week-total-row"))) {
      return;
    }

    const month = getSelectedMonth();
    const collapsedWeekIndexes = readCollapsedWeekIndexes(month);
    let pendingWeekRows = [];
    let weekIndex = 0;

    rows.forEach((row) => {
      if (!row.classList.contains("week-total-row")) {
        pendingWeekRows.push(row);
        return;
      }

      const weekRows = [...pendingWeekRows];
      const currentWeekIndex = weekIndex;
      const toggleButton = row.querySelector("[data-week-toggle]");

      const setWeekCollapsed = (collapsed, persist = true) => {
        weekRows.forEach((weekRow) => {
          weekRow.hidden = collapsed;
        });
        row.classList.toggle("is-collapsed", collapsed);
        if (toggleButton) {
          toggleButton.setAttribute("aria-expanded", String(!collapsed));
          const label = collapsed ? "Ouvrir la semaine" : "Replier la semaine";
          toggleButton.setAttribute("aria-label", label);
          toggleButton.title = label;
        }
        if (persist) {
          if (collapsed) {
            collapsedWeekIndexes.add(currentWeekIndex);
          } else {
            collapsedWeekIndexes.delete(currentWeekIndex);
          }
          persistCollapsedWeekIndexes(month, collapsedWeekIndexes);
        }
      };

      setWeekCollapsed(collapsedWeekIndexes.has(currentWeekIndex), false);

      if (toggleButton) {
        toggleButton.addEventListener("click", () => {
          const isCollapsed = row.classList.contains("is-collapsed");
          setWeekCollapsed(!isCollapsed, true);
        });
      }

      pendingWeekRows = [];
      weekIndex += 1;
    });
  }

  function initDayTypeFilter() {
    const filterBar = document.querySelector("[data-day-filter-bar]");
    const dayRows = Array.from(document.querySelectorAll("[data-day-entry-row]"));
    const weekTotalRows = Array.from(document.querySelectorAll("[data-week-total-row]"));
    const emptyRow = document.querySelector("[data-filter-empty-row]");
    if (!filterBar || dayRows.length === 0) {
      return;
    }

    const filterButtons = Array.from(filterBar.querySelectorAll("[data-day-filter]"));
    const month = getSelectedMonth();

    const applyFilter = (filterValue, persist = true) => {
      const normalizedFilter = filterButtons.some(
        (button) => button.dataset.dayFilter === filterValue
      )
        ? filterValue
        : "all";

      filterButtons.forEach((button) => {
        const isActive = button.dataset.dayFilter === normalizedFilter;
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-pressed", String(isActive));
      });

      const visibleWeekKeys = new Set();
      let visibleDayRowCount = 0;

      dayRows.forEach((row) => {
        const rowDayType = row.dataset.dayType || "";
        const isVisible = normalizedFilter === "all" || rowDayType === normalizedFilter;
        row.classList.toggle("is-filter-hidden", !isVisible);
        if (isVisible) {
          visibleDayRowCount += 1;
          const weekKey = row.dataset.weekKey || "";
          if (weekKey) {
            visibleWeekKeys.add(weekKey);
          }
        }
      });

      weekTotalRows.forEach((row) => {
        const weekKey = row.dataset.weekKey || "";
        const isVisible = normalizedFilter === "all" || visibleWeekKeys.has(weekKey);
        row.classList.toggle("is-filter-hidden", !isVisible);
      });

      if (emptyRow) {
        emptyRow.hidden = visibleDayRowCount !== 0;
      }

      if (persist) {
        persistDayFilter(month, normalizedFilter);
      }
    };

    const initialFilter = readDayFilter(month);
    applyFilter(initialFilter, false);

    filterButtons.forEach((button) => {
      button.addEventListener("click", () => {
        applyFilter(button.dataset.dayFilter || "all", true);
      });
    });
  }

  function initAuthPremiumEffects() {
    if (!document.body.classList.contains("auth-premium-page")) {
      return;
    }

    const card = document.querySelector(".login-card-premium");
    if (card) {
      card.addEventListener("pointermove", (event) => {
        if (!window.hoursMotion.allowsEffects()) return;
        const bounds = card.getBoundingClientRect();
        const ratioX = (event.clientX - bounds.left) / bounds.width;
        const ratioY = (event.clientY - bounds.top) / bounds.height;
        const x = ratioX * 100;
        const y = ratioY * 100;
        card.style.setProperty("--pointer-x", `${x}%`);
        card.style.setProperty("--pointer-y", `${y}%`);
        card.style.setProperty("--tilt-x", `${(0.5 - ratioY) * 4}deg`);
        card.style.setProperty("--tilt-y", `${(ratioX - 0.5) * 6}deg`);
      });

      card.addEventListener("pointerleave", () => {
        card.style.removeProperty("--pointer-x");
        card.style.removeProperty("--pointer-y");
        card.style.removeProperty("--tilt-x");
        card.style.removeProperty("--tilt-y");
      });
    }

    document.querySelectorAll("[data-ripple]").forEach((element) => {
      element.addEventListener("pointerdown", (event) => {
        if (!window.hoursMotion.allowsEffects()) {
          return;
        }

        element.classList.remove("is-pressed");
        void element.offsetWidth;
        element.classList.add("is-pressed");
        window.setTimeout(() => element.classList.remove("is-pressed"), 260);

        const bounds = element.getBoundingClientRect();
        const dot = document.createElement("span");
        dot.className = "ripple-dot";
        dot.style.left = `${event.clientX - bounds.left}px`;
        dot.style.top = `${event.clientY - bounds.top}px`;
        element.appendChild(dot);
        window.setTimeout(() => dot.remove(), 650);
      });
    });
  }

  function initHomePremiumEffects() {
    if (!document.body.classList.contains("home-premium-page")) {
      return;
    }

    document
      .querySelectorAll(".page-header-premium, .premium-surface, .premium-mini-card")
      .forEach((surface) => {
        surface.addEventListener("pointermove", (event) => {
          if (!window.hoursMotion.allowsEffects()) return;
          const bounds = surface.getBoundingClientRect();
          const ratioX = (event.clientX - bounds.left) / bounds.width;
          const ratioY = (event.clientY - bounds.top) / bounds.height;
          const x = ratioX * 100;
          const y = ratioY * 100;
          surface.style.setProperty("--pointer-x", `${x}%`);
          surface.style.setProperty("--pointer-y", `${y}%`);
          surface.style.setProperty("--tilt-x", `${(0.5 - ratioY) * 3.5}deg`);
          surface.style.setProperty("--tilt-y", `${(ratioX - 0.5) * 5.5}deg`);
        });

        surface.addEventListener("pointerleave", () => {
          surface.style.removeProperty("--pointer-x");
          surface.style.removeProperty("--pointer-y");
          surface.style.removeProperty("--tilt-x");
          surface.style.removeProperty("--tilt-y");
        });
      });

    document.querySelectorAll(".home-premium-page [data-ripple]").forEach((element) => {
      element.addEventListener("pointerdown", (event) => {
        if (!window.hoursMotion.allowsEffects()) {
          return;
        }

        element.classList.remove("is-pressed");
        void element.offsetWidth;
        element.classList.add("is-pressed");
        window.setTimeout(() => element.classList.remove("is-pressed"), 260);

        const bounds = element.getBoundingClientRect();
        const dot = document.createElement("span");
        dot.className = "ripple-dot";
        dot.style.left = `${event.clientX - bounds.left}px`;
        dot.style.top = `${event.clientY - bounds.top}px`;
        element.appendChild(dot);
        window.setTimeout(() => dot.remove(), 650);
      });
    });
  }

  function initHomeMotionPolish() {
    if (!document.body.classList.contains("home-premium-page")) {
      return;
    }

    const shouldReduceMotion = () => !window.hoursMotion.allowsEffects();

    const stagedGroups = [
      ".cockpit-dashboard > .premium-surface",
      ".cockpit-badge",
      ".history-entry-card",
      ".history-quickfilter-chip",
      ".calendar-summary-chip",
      ".calendar-legend-item",
    ];

    if (!shouldReduceMotion()) {
      stagedGroups.forEach((selector) => {
        document.querySelectorAll(selector).forEach((element, index) => {
          element.classList.add("motion-fade-in");
          element.style.setProperty("--motion-order", String(Math.min(index, 5)));
        });
      });

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          document.querySelectorAll(".motion-fade-in").forEach((element) => {
            element.classList.add("is-visible");
          });
        });
      });
    }

    const calendarPanel = document.querySelector(".calendar-panel");
    document.querySelectorAll(".calendar-nav-button[href]").forEach((link) => {
      link.addEventListener("click", (event) => {
        if (
          shouldReduceMotion() ||
          !calendarPanel ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }

        event.preventDefault();
        calendarPanel.classList.add("is-month-transitioning");
        window.setTimeout(() => {
          window.location.href = link.href;
        }, 120);
      });
    });
  }

  window.addEventListener("hours:settings-changed", syncAppearanceDescriptions);

  document.addEventListener("DOMContentLoaded", () => {
    let storedTheme = "light";
    let storedStyle = "premium";
    try {
      storedTheme = localStorage.getItem(THEME_KEY) || "light";
      storedStyle = localStorage.getItem(STYLE_KEY) || "";
    } catch (error) {
      storedTheme = "light";
      storedStyle = "";
    }
    const initialTheme = normalizeTheme(
      document.documentElement.getAttribute("data-theme") || storedTheme
    );
    applyTheme(initialTheme, false);
    applyStyle(
      document.documentElement.getAttribute("data-style") ||
        normalizeStyle(storedStyle, initialTheme),
      false
    );
    initThemeSelectors();
    initStyleSelectors();
    initEntryFormToggle();
    initPayPeriodToggle();
    initWeekRowsToggle();
    initDayTypeFilter();
    initAuthPremiumEffects();
    initHomePremiumEffects();
    initHomeMotionPolish();
  });
})();
