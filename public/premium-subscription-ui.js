(() => {
  const dialog = document.querySelector("[data-premium-offer-dialog]");
  if (!dialog) return;

  const openDialog = () => {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
      return;
    }
    dialog.setAttribute("open", "");
  };

  const closeDialog = () => {
    if (typeof dialog.close === "function") {
      dialog.close();
      return;
    }
    dialog.removeAttribute("open");
  };

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;

    if (event.target.closest("[data-premium-offer-open]")) {
      openDialog();
      return;
    }

    if (event.target.closest("[data-premium-dialog-close]")) {
      closeDialog();
      return;
    }

    if (event.target === dialog) closeDialog();
  });
})();
