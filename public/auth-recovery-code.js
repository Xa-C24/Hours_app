(() => {
  const copyToClipboard = async (value) => {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch {
        // Try the legacy path for browsers that reject the Clipboard API.
      }
    }

    const input = document.createElement("textarea");
    input.value = value;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.append(input);
    input.select();

    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    input.remove();
    return copied;
  };

  document.querySelectorAll("[data-copy-recovery-code]").forEach((button) => {
    button.addEventListener("click", async () => {
      const box = button.closest(".recovery-code-box");
      const code = box?.querySelector("[data-recovery-code]")?.textContent?.trim();
      const status = box?.querySelector("[data-recovery-copy-status]");
      if (!code || !status) return;

      button.disabled = true;
      status.textContent = "";
      const copied = await copyToClipboard(code);
      status.textContent = copied
        ? "Code copié."
        : "Copie impossible. Sélectionnez le code pour le copier.";
      button.disabled = false;
    });
  });
})();
