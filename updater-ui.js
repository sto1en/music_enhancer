(() => {
  "use strict";
  const host = "ru.sto1en.music_enhancer_updater";
  const loadedBuildAt = "__ME_BUILD_AT__";
  const loadedVersion = chrome.runtime.getManifest().version;
  const status = document.getElementById("updateStatus");
  const detail = document.getElementById("updateDetail");
  const button = document.getElementById("updateNow");
  if (!status || !detail || !button) return;
  let busy = false, reloadNeeded = false;
  let lastUpdate = "", requestedUpdateAt = null;
  function paint(reply) {
    if (!reply || !reply.ok) {
      reloadNeeded = false;
      status.textContent = "Обновлятор недоступен";
      detail.textContent = reply?.error || "Установите локальный помощник через tools/Install-MusicEnhancerUpdater.cmd.";
      button.textContent = "Обновить";
      button.disabled = true;
      return;
    }
    const s = reply.state || {};
    const updating = reply.queued || /updating|testing|reloading|initial build/i.test(s.status || "");
    const pending = s.status === "updated on disk (reload pending)";
    const verified = /^PASS/.test(s.lastTest || "");
    const differentVersion = s.version && s.version !== loadedVersion;
    reloadNeeded = !updating && verified && (pending || (differentVersion && /up to date|watching/i.test(s.status || "")));
    if (reloadNeeded && requestedUpdateAt !== null && s.lastUpdate && s.lastUpdate !== requestedUpdateAt) {
      requestedUpdateAt = null;
      chrome.runtime.reload();
      return;
    }
    lastUpdate = s.lastUpdate || lastUpdate;
    status.textContent = updating ? "Обновление выполняется…" : reloadNeeded ? "Сборка готова · нужна перезагрузка" : /blocked|failed|error|pending/i.test(s.status || "") ? "Требуется внимание" : "Локальный обновлятор";
    detail.textContent = [ "В Edge v" + loadedVersion, s.version ? "на диске v" + s.version : "", s.lastCommit || "", s.status || "", reloadNeeded ? "Перезагрузите расширение, затем вкладку с музыкой." : s.lastError || ""].filter(Boolean).join(" · ");
    if (reply.queued) detail.textContent = "Команда в очереди · " + detail.textContent;
    button.textContent = reloadNeeded ? "Перезагрузить расширение" : "Обновить";
    button.disabled = updating || (!reloadNeeded && reply.online !== true);
    if (!reply.online && !reloadNeeded) detail.textContent += " · Запустите Music Enhancer Dev в трее.";
  }
  async function send(action) {
    if (busy) return;
    busy = true;
    if (action === "update") { requestedUpdateAt = lastUpdate; button.disabled = true; status.textContent = "Запрашиваем обновление…"; }
    try {
      let result = await chrome.runtime.sendNativeMessage(host, {action});
      if (action === "status" && result?.ok && result.state?.status === "updated on disk (reload pending)"
          && loadedBuildAt !== ["__ME","BUILD","AT__"].join("_")) {
        try {
          const confirmation = await chrome.runtime.sendNativeMessage(host, {action:"reloaded", builtAt:loadedBuildAt});
          // A stale popup must never replace a valid status with a failed acknowledgement.
          if (confirmation?.ok) result = confirmation;
        } catch (_) { /* Keep the pending status when confirmation fails. */ }
      }
      paint(result);
    } catch (_) {
      paint({ok:false,error:"Нет связи с локальным помощником. Запустите установку tools/Install-MusicEnhancerUpdater.cmd."});
    } finally { busy = false; }
  }
  button.addEventListener("click", () => { if(reloadNeeded)chrome.runtime.reload();else void send("update"); });
  void send("status");
  setInterval(() => { void send("status"); }, 5000);
})();
