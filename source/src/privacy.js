import { nativeMessage, t } from "./i18n.js";

export function createPasswordDialog(backstack) {
  const byId = id => document.getElementById(id);
  const dialog = byId("privacyDialog");
  const input = byId("privacyPassword");
  const confirmation = byId("privacyConfirmation");
  const form = dialog.querySelector("form");
  const error = byId("privacyError");
  const cancel = byId("privacyCancel");
  const submit = byId("privacyAccept");

  return function ask(mode, action) {
    if (dialog.open) return Promise.resolve(null);
    const creating = mode === "enable" || mode === "export";
    const mandatory = mode === "unlock";
    byId("privacyTitle").textContent = t("privacy." + mode);
    byId("privacyNote").textContent = t("privacy." + mode + "Hint");
    byId("privacyLabel").textContent = t("privacy.password");
    byId("privacyRepeat").hidden = !creating;
    byId("privacyRepeat").querySelector("span").textContent = t("privacy.repeat");
    confirmation.required = creating;
    cancel.hidden = mandatory;
    cancel.textContent = t("dialog.cancel");
    submit.textContent = t("dialog.confirm");
    error.textContent = "";
    form.reset();
    let busy = false;
    let result = null;
    const dismiss = () => { if (!mandatory && !busy) dialog.close(); };
    cancel.onclick = dismiss;
    dialog.oncancel = e => { e.preventDefault(); dismiss(); };
    form.onsubmit = async e => {
      e.preventDefault();
      if (busy) return;
      if (creating && Array.from(input.value).length < 8) {
        error.textContent = t("privacy.short");
        return;
      }
      if (creating && input.value !== confirmation.value) {
        error.textContent = t("privacy.mismatch");
        confirmation.focus();
        return;
      }
      busy = submit.disabled = cancel.disabled = true;
      error.textContent = "";
      try {
        const request = action(input.value);
        form.reset();
        result = await request;
        dialog.close();
      } catch (err) {
        error.textContent = nativeMessage(err);
        input.focus();
      } finally {
        busy = submit.disabled = cancel.disabled = false;
      }
    };
    return new Promise(resolve => {
      dialog.onclose = () => {
        backstack.remove("privacy");
        form.reset();
        form.onsubmit = dialog.onclose = dialog.oncancel = cancel.onclick = null;
        resolve(result);
      };
      dialog.showModal();
      input.focus();
      if (!mandatory) backstack.push("privacy", dismiss);
    });
  };
}
