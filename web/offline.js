import { intoView } from "./into-view.js";
import { visibleTimers } from "./visible-time.js";
// The update this page offers, by the label of its button; "" when none.
let offered = "";
/* What to do about a failure that only the offered update fixes, ending with
   `next`: after a deploy the server no longer has this build's versioned
   files, and the page keeps running this build until the user chooses the
   update (web/README.md, "Offline behaviour"). "" when no update is offered. */
export function updateAdvice(next) {
  return offered ? `An updated version of the app is ready. Use “${offered}”, then ${next}.` : "";
}
export function setupOffline($) {
  offered = "";
  const prepareButton = $("prepare-offline"), prepareLabel = prepareButton.textContent;
  const offerReload = (message) => {
    prepareButton.disabled = false;
    prepareButton.textContent = "Reload to retry offline setup";
    prepareButton.onclick = () => location.reload();
    $("offline-state").textContent = message;
  };
  const deadlines = visibleTimers();
  let generation = 0, pending = null;
  function supersedeOffline() {
    generation++;
    pending?.abort();
    pending = null;
    return generation;
  }
  function offlineMessage(worker, type, onProgress = () => {}) {
    const controller = new AbortController();
    pending = controller;
    return new Promise((resolve, reject) => {
      let channel = null, timeout = null, settled = false;
      const settle = (error, message) => {
        if (settled) return;
        settled = true;
        deadlines.clearTimer(timeout);
        controller.signal.removeEventListener("abort", cancel);
        if (pending === controller) pending = null;
        if (channel) {
          channel.port1.onmessage = channel.port1.onmessageerror = null;
          channel.port1.close();
          // On a failed post this port was never transferred. After transfer,
          // closing the detached local endpoint is harmless.
          channel.port2.close?.();
        }
        if (error) reject(error);
        else resolve(message);
      };
      const cancel = () => settle(new DOMException("Offline request superseded", "AbortError"));
      try {
        channel = new MessageChannel();
        controller.signal.addEventListener("abort", cancel, { once: true });
        // An inactivity deadline: tens of megabytes on a slow connection can
        // legitimately take longer than five minutes, but a download that
        // stops reporting progress for that long has stalled. An app switch
        // stops the worker too, so only visible time counts (visible-time.js).
        const arm = () => {
          deadlines.clearTimer(timeout);
          timeout = deadlines.setTimer(() => settle(
            Error("Offline preparation did not finish. Go online and retry."),
          ), 300000);
        };
        arm();
        channel.port1.onmessage = ({ data: m }) => {
          if (settled) return;
          if (!m || typeof m !== "object") {
            settle(Error("Invalid offline worker response. Retry."));
            return;
          }
          if (m.done || m.error) {
            settle(m.error ? Object.assign(Error(m.error), { gone: m.gone === true }) : null, m);
          } else if (m.progress !== undefined) { arm(); onProgress(m); }
        };
        channel.port1.onmessageerror = () => settle(
          Error("Could not read the offline worker response. Retry."),
        );
        worker.postMessage({ type }, [channel.port2]);
      } catch (error) {
        settle(error);
      }
    });
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("./sw.js")
      .then(async (registration) => {
        // The button inside the collapsed offline section is easy to miss,
        // so a banner at the top of the page mirrors it: a phone that never
        // updates keeps every old recognition bug.
        const updateButton = $("update-app"),
          banner = $("update-banner"),
          bannerText = $("update-text"),
          bannerButton = $("update-banner-button"),
          offer = bannerText.textContent;
        let controller = navigator.serviceWorker.controller,
          needsReload = false,
          reloadRequested = false,
          started = null;
        const start = (worker) => {
          started = worker;
          worker.postMessage({ type: "ACTIVATE" });
        };
        const offerUpdate = () => {
          const available = Boolean(registration.waiting) || needsReload;
          updateButton.hidden = !available;
          banner.hidden = !available;
          updateButton.textContent = registration.waiting
            ? "Update app & reload"
            : "Reload updated app";
          bannerButton.textContent = updateButton.textContent;
          offered = available ? updateButton.textContent : "";
          // A still newer version has taken the place of the one that was to start.
          if (reloadRequested && registration.waiting && registration.waiting !== started) start(registration.waiting);
        };
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          const next = navigator.serviceWorker.controller;
          if (controller && next !== controller) {
            needsReload = true;
            supersedeOffline();
            $("prepare-offline").disabled = false;
            $("offline-state").textContent =
              "App updated. Reload the updated app before preparing offline use.";
          }
          controller = next;
          if (reloadRequested) location.reload();
          else offerUpdate();
        });
        updateButton.onclick = bannerButton.onclick = () => {
          // Another tab may already have activated the waiting worker. Keep
          // this tab's work until its user chooses to reload the updated app.
          const waiting = registration.waiting;
          if (!waiting) {
            location.reload();
            return;
          }
          const downloading = prepareButton.disabled;
          supersedeOffline();
          reloadRequested = true;
          updateButton.disabled = bannerButton.disabled = true;
          bannerText.textContent = $("offline-state").textContent =
            `The new version is starting. ${downloading ? "The download for offline use goes on after that." : "The app reloads by itself."}`;
          try {
            // The new version waits as long as the running one has something to do.
            registration.active?.postMessage({ type: "STOP_DOWNLOADS" });
            start(waiting);
            // For the page after the reload, which goes on with it.
            if (downloading) history.replaceState({ download: true }, "");
          } catch (error) {
            reloadRequested = false;
            bannerText.textContent = offer;
            updateButton.disabled = bannerButton.disabled = false;
            $("prepare-offline").disabled = false;
            $("offline-state").textContent = error.message || String(error);
            offerUpdate();
          }
        };
        offerUpdate();
        // Registration can succeed even though its install later fails. ready
        // never rejects in that case. Keep observing it (a slow install may
        // still succeed), but always offer an explicit, non-destructive retry.
        let awaitingFirstInstall = true, startupHelp = false;
        const installHelp = message => {
          if (awaitingFirstInstall && !registration.active) { startupHelp = true; offerReload(message); }
        };
        const startupTimer = setTimeout(() => installHelp(
          "Offline setup is taking longer than expected. You can keep waiting, or go online and reload to retry. Your saved puzzle is unchanged.",
        ), 300000);
        const watchInstall = () => {
          const worker = registration.installing;
          if (!worker) {
            if (!registration.active && !registration.waiting) {
              clearTimeout(startupTimer);
              installHelp("Offline setup did not finish. Go online and reload to retry. Your saved puzzle is unchanged.");
            }
            return;
          }
          const changed = () => {
            offerUpdate();
            if (worker.state === "redundant") {
              clearTimeout(startupTimer);
              installHelp("Offline setup failed. Go online and reload to retry. Your saved puzzle is unchanged.");
            }
            if (["activated", "redundant"].includes(worker.state)) worker.removeEventListener("statechange", changed);
          };
          worker.addEventListener("statechange", changed);
          changed();
        };
        registration.addEventListener("updatefound", watchInstall);
        watchInstall();
        const ready = await navigator.serviceWorker.ready;
        awaitingFirstInstall = false;
        clearTimeout(startupTimer);
        // True from now on: the worker is there once it has stored the app itself.
        if (!needsReload) $("offline-state").textContent = startupHelp
          ? "Offline setup recovered. Download the offline assets to prepare this device."
          : "Without a connection the app opens and solves. Reading a picture needs this download once.";
        prepareButton.textContent = prepareLabel;
        prepareButton.disabled = false;
        $("prepare-offline").onclick = async () => {
          // A retained old document must not certify a different build's cache.
          // Updating in another tab never reloads this tab without its consent.
          if (needsReload) {
            $("offline-state").textContent =
              "Reload the updated app before preparing offline use.";
            return;
          }
          const button = $("prepare-offline"), id = supersedeOffline(), worker = ready.active;
          const current = () => id === generation && worker === ready.active;
          button.disabled = true;
          try {
            const result = await offlineMessage(worker, "PREPARE_OFFLINE", (m) => {
              if (current()) $("offline-state").textContent =
                `Downloading offline assets: ${m.progress} / ${m.total}`;
            });
            if (!current()) return;
            if (result.ready !== true)
              throw Error("Offline verification did not complete. Go online and retry.");
            let persistent = false;
            try {
              persistent = Boolean(await navigator.storage?.persist?.());
            } catch {
              /* Persistence is a request, never a requirement. */
            }
            if (!current()) return;
            $("offline-state").textContent = persistent
              ? "Offline assets are ready on this device, and the browser granted persistent storage."
              : "Offline assets are ready on this device. Browser storage can still be cleared or evicted.";
          } catch (e) {
            // A file this build needs is gone from the server after a deploy:
            // retrying cannot bring it back, the waiting update can.
            const advice = e.gone ? updateAdvice("download for offline use again") : "";
            if (current()) $("offline-state").textContent = advice
              ? `Some of this version’s files are no longer on the server. ${advice}`
              : e.message;
          } finally {
            if (id === generation) button.disabled = false;
          }
        };
        if (history.state?.download) {
          history.replaceState(null, "");
          // Back to where it was started, or nobody would see how it ends: the
          // page has come up with that section closed. At once, since WebKit
          // stops a glide when the page changes under it, as it does here.
          prepareButton.closest("details").open = true;
          intoView(prepareButton, "start", false);
          prepareButton.onclick();
        } else if (!needsReload) {
          const id = supersedeOffline(), worker = ready.active;
          offlineMessage(worker, "OFFLINE_STATUS")
            .then((m) => {
              // A cheap startup presence check cannot override a newer full
              // verification result, progress message or validation failure.
              if (id === generation && worker === ready.active && m.ready === true)
                $("offline-state").textContent =
                  "Offline assets are ready on this device.";
            })
            .catch(() => {});
        }
      })
      .catch((e) => {
        // A failed script fetch can succeed after a reload. A refusal (site data
        // blocked, insecure or unsupported context) repeats on every reload.
        const reason = `Offline caching unavailable: ${String(e?.message ?? e).replace(/\.+$/, "")}.`;
        if (e?.name === "TypeError" || ["NetworkError", "AbortError", "InvalidStateError"].includes(e?.name))
          return offerReload(`${reason} Go online and reload to retry.`);
        prepareButton.textContent = prepareLabel;
        prepareButton.disabled = true;
        $("offline-state").textContent = reason;
      });
  } else {
    $("prepare-offline").disabled = true;
    $("offline-state").textContent =
      "This browser does not support offline caching.";
  }
}
