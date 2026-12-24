(() => {
  "use strict";
  const host = "ru.sto1en.music_enhancer_updater";
  const loadedBuildAt = "__ME_BUILD_AT__";
  const status = document.getElementById("updateStatus");
  const detail = document.getElementById("updateDetail");
  const button = document.getElementById("updateNow");
  if (!status || !detail || !button) return;
  let busy = false;
  let lastUpdate = "";
  let requestedUpdateAt = null;
  function paint(reply) {
    if (!reply || !reply.ok) {
      status.textContent = "Обновлятор недоступен";
      detail.textContent = reply?.error || "Установите локальный помощник через tools/Install-MusicEnhancerUpdater.cmd.";
      button.disabled = true;
      return;
    }
    const s = reply.state || {};
    if (requestedUpdateAt !== null && s.lastUpdate && s.lastUpdate !== requestedUpdateAt
        && /^PASS/.test(s.lastTest || "") && s.status === "updated on disk (reload pending)") {
      requestedUpdateAt = null;
      chrome.runtime.reload();
      return;
    }
    lastUpdate = s.lastUpdate || lastUpdate;
    const updating = reply.queued || /updating|testing|reloading|initial build/i.test(s.status || "");
    status.textContent = updating ? "Обновление выполняется…" : /blocked|failed|error|pending/i.test(s.status || "") ? "Требуется внимание" : "Локальный обновлятор";
    detail.textContent = [s.version ? "v" + s.version : "", s.lastCommit || "", s.status || "", s.lastError || ""].filter(Boolean).join(" · ") || "Готов к проверке";
    if (reply.queued) detail.textContent = "Команда в очереди · " + detail.textContent;
    button.disabled = updating || reply.online !== true;
    if (!reply.online) detail.textContent += " · Запустите Music Enhancer Dev в трее.";
  }
  async function send(action) {
    if (busy) return;
    busy = true;
    if (action === "update") { requestedUpdateAt = lastUpdate; button.disabled = true; status.textContent = "Запрашиваем обновление…"; }
    try {
      let result = await chrome.runtime.sendNativeMessage(host, {action});
      if (action === "status" && result?.state?.status === "updated on disk (reload pending)"
          && loadedBuildAt !== ["__ME","BUILD","AT__"].join("_")) {
        try { result = await chrome.runtime.sendNativeMessage(host, {action:"reloaded", builtAt:loadedBuildAt}); }
        catch (_) { /* Keep the pending status when confirmation fails. */ }
      }
      paint(result);
    } catch (_) {
      paint({ok:false,error:"Нет связи с локальным помощником. Запустите установку tools/Install-MusicEnhancerUpdater.cmd."});
    } finally { busy = false; }
  }
  button.addEventListener("click", () => { void send("update"); });
  void send("status");
  setInterval(() => { void send("status"); }, 5000);
})();
