const GA_MEASUREMENT_ID = "G-X4WF8EFKG9";
const CONSENT_KEY = "beareab-analytics-consent-v1";
const GOOGLE_COOKIE_NAMES = ["_ga"];
let analyticsReady = false;
let appliedConsent = null;
let declinedInMemory = false;

function validMeasurementId() {
  return /^G-[A-Z0-9]+$/i.test(GA_MEASUREMENT_ID);
}

function privacySignalEnabled() {
  const doNotTrackValues = [
    navigator.doNotTrack,
    window.doNotTrack,
    navigator.msDoNotTrack
  ];

  return (
    navigator.globalPrivacyControl === true ||
    doNotTrackValues.some((value) => value === "1" || value === "yes")
  );
}

function readConsent() {
  if (declinedInMemory) return "denied";
  try {
    return localStorage.getItem(CONSENT_KEY);
  } catch {
    return null;
  }
}

function writeConsent(value) {
  try {
    if (value === null) localStorage.removeItem(CONSENT_KEY);
    else localStorage.setItem(CONSENT_KEY, value);
    declinedInMemory = false;
    return true;
  } catch {
    // If saving fails, keep analytics off and don't ask on every player navigation.
    declinedInMemory = value !== null;
    return false;
  }
}

function announcePreference(value) {
  const announcement = document.createElement("p");
  announcement.className = "visually-hidden";
  announcement.setAttribute("role", "status");
  announcement.setAttribute("aria-live", "polite");
  announcement.textContent = value === "enhanced" ? "Analytics and Google signals allowed."
    : value === "granted" ? "Basic analytics only."
    : value === null ? "Saved choice cleared." : "Analytics declined.";
  document.body.append(announcement);

  window.setTimeout(() => announcement.remove(), 4000);
}

function restoreFocusAfterPrompt(promptHadFocus) {
  if (!promptHadFocus) return;

  const brandLink = document.querySelector(".site-header .brand");
  brandLink?.focus({ preventScroll: true });
}

function applyConsent(value) {
  // The original "granted" choice always means basic analytics only.
  const allowed = validMeasurementId() && !privacySignalEnabled() &&
    (value === "granted" || value === "enhanced");
  window[`ga-disable-${GA_MEASUREMENT_ID}`] = !allowed;
  if (!allowed) {
    appliedConsent = null;
    window.dispatchEvent(new Event("beareab-analytics-disabled"));
    if (analyticsReady || value === "denied") deleteAnalyticsCookies();
    return;
  }
  if (value === appliedConsent) return;

  if (!analyticsReady) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
    window.gtag("js", new Date());
  }

  window.gtag("config", GA_MEASUREMENT_ID, {
    send_page_view: !analyticsReady,
    allow_ad_personalization_signals: false,
    allow_google_signals: value === "enhanced",
    anonymize_ip: true
  });
  appliedConsent = value;
  if (analyticsReady) return;

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
  document.head.append(script);
  analyticsReady = true;
}

function track(name, parameters = {}) {
  if (!analyticsReady || typeof window.gtag !== "function" ||
      !appliedConsent || privacySignalEnabled() || readConsent() !== appliedConsent) return false;
  window.gtag("event", name, parameters);
  return true;
}

function deleteAnalyticsCookies() {
  const hostParts = window.location.hostname.split(".");
  const domains = [
    window.location.hostname,
    `.${window.location.hostname}`,
    hostParts.length > 2 ? `.${hostParts.slice(-2).join(".")}` : null
  ].filter(Boolean);

  document.cookie.split(";").forEach((rawCookie) => {
    const name = rawCookie.split("=")[0].trim();
    if (!GOOGLE_COOKIE_NAMES.some((prefix) => name === prefix || name.startsWith(`${prefix}_`))) return;

    document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
    domains.forEach((domain) => {
      document.cookie = `${name}=; Max-Age=0; path=/; domain=${domain}; SameSite=Lax`;
    });
  });
}

function setConsent(value) {
  const prompt = document.querySelector(".analytics-consent");
  const promptHadFocus = prompt?.contains(document.activeElement) === true;

  if (privacySignalEnabled() && value !== null && value !== "denied") return;
  const saved = writeConsent(value);
  applyConsent(saved ? value : null);

  prompt?.remove();
  updatePreferenceStatus();
  announcePreference(saved ? value : "denied");
  restoreFocusAfterPrompt(promptHadFocus);
  if (value === null) showConsentPrompt();
}

function clearConsent() {
  setConsent(null);
  deleteAnalyticsCookies();
}

function updatePreferenceStatus() {
  const status = document.querySelector("[data-analytics-status]");
  if (!status) return;

  if (!validMeasurementId()) {
    status.textContent = "Analytics is not active because the site has not been connected to a GA4 Measurement ID.";
    return;
  }

  if (privacySignalEnabled()) {
    status.textContent = "Analytics is off because your browser is sending a privacy signal.";
    return;
  }

  const consent = readConsent();
  if (consent === "enhanced") {
    status.textContent = "Analytics and Google signals are allowed on this device.";
  } else if (consent === "granted") {
    status.textContent = "Only basic analytics is allowed on this device. Google signals is off.";
  } else if (consent === "denied") {
    status.textContent = "Analytics is currently declined on this device.";
  } else {
    status.textContent = "No analytics choice has been saved on this device.";
  }
}

function showConsentPrompt() {
  if (!validMeasurementId() || privacySignalEnabled() || readConsent()) return;

  const region = document.createElement("section");
  region.className = "analytics-consent";
  region.setAttribute("aria-labelledby", "analytics-consent-title");
  region.setAttribute("aria-describedby", "analytics-consent-description");

  const inner = document.createElement("div");
  inner.className = "analytics-consent-inner";

  const copy = document.createElement("p");
  const title = document.createElement("strong");
  title.id = "analytics-consent-title";
  title.textContent = "Optional analytics.";
  const description = document.createElement("span");
  description.id = "analytics-consent-description";
  description.textContent = "May I use Google Analytics to count visits, plays and downloads?";
  const extra = document.createElement("label");
  const enhanced = document.createElement("input");
  enhanced.type = "checkbox";
  enhanced.autocomplete = "off";
  extra.append(enhanced, "Also let Google signals use ad IDs for group reports on age, gender and interests.");
  copy.append(
    title,
    " ",
    description,
    " ",
    Object.assign(document.createElement("a"), {
      href: "/privacy.html#what-is-measured",
      textContent: "Details"
    }),
    extra
  );

  const actions = document.createElement("div");
  actions.className = "analytics-consent-actions";

  const allow = document.createElement("button");
  allow.type = "button";
  allow.textContent = "Allow analytics";
  allow.dataset.consentAction = "allow";
  allow.addEventListener("click", () => setConsent(enhanced.checked ? "enhanced" : "granted"));

  const decline = document.createElement("button");
  decline.type = "button";
  decline.textContent = "No thanks";
  decline.dataset.consentAction = "decline";
  decline.addEventListener("click", () => setConsent("denied"));

  actions.append(allow, decline);
  inner.append(copy, actions);
  region.append(inner);

  // Keep the player first and stay outside the controls it redraws. Navigation
  // replaces main, so the new page gets its own placement on refresh.
  const main = document.querySelector("main") || document.body;
  const lead = main.querySelector(
    ":scope > .front, :scope > .catalog-feature, :scope > .page-head, :scope > .statement-layout," +
    ".scene-heading, .scene-index > p, .song-sheet, .about-copy > section"
  );
  if (lead) lead.after(region);
  else main.append(region);
}

function downloadFormatFromUrl(url) {
  if (url.includes("-flac.zip")) return "flac_zip";
  if (url.includes("-mp3-320.zip")) return "mp3_320_zip";
  if (url.includes("-mp3.zip")) return "mp3_128_zip";
  return null;
}

function observeSiteEvents() {
  document.addEventListener("click", (event) => {
    const target = event.target.closest("a[href]");
    if (!target) return;

    const href = target.href;
    const downloadFormat = downloadFormatFromUrl(target.pathname);
    const pressImage = target.matches("main.press a[download]") &&
      target.pathname.endsWith(".jpg") && target.pathname.split("/").pop();
    if (target.dataset.pressAsset || pressImage) {
      track("press_download", { asset_name: target.dataset.pressAsset || pressImage });
    }

    if (downloadFormat && target.classList.contains("format-option")) {
      const card = target.closest(".download-card");
      const section = target.closest(".download-catalog");
      track("release_download", {
        project: target.dataset.artist || section?.id || "",
        release_id: target.dataset.release || card?.id?.replace(/-download$/, "") || "",
        release_title: target.dataset.title || card?.querySelector("h3")?.textContent?.trim() || "",
        download_format: downloadFormat
      });
    }

    if (target.hostname.endsWith(".bandcamp.com")) {
      track("bandcamp_click", { link_url: href, destination: target.hostname });
    }

    if (href.startsWith("https://www.paypal.com/ncp/payment/")) {
      track("support_handoff", {
        support_provider: "paypal",
        support_placement: "support_page"
      });
    }
  });

}

function setupPreferences() {
  updatePreferenceStatus();
  document.querySelectorAll("[data-analytics-choice]").forEach((button) => {
    button.disabled = privacySignalEnabled() && ["allow", "enhanced"].includes(button.dataset.analyticsChoice);
    if (button.dataset.bound) return;
    button.dataset.bound = "1";
    button.addEventListener("click", () => {
      const choice = button.dataset.analyticsChoice;
      if (choice === "reset") {
        clearConsent();
      } else if (choice === "allow") {
        setConsent("granted");
      } else if (choice === "enhanced") {
        setConsent("enhanced");
      } else if (choice === "deny") {
        setConsent("denied");
      }
    });
  });
}

window.beareabAnalytics = {
  track,
  allow: () => setConsent("granted"),
  decline: () => setConsent("denied"),
  refresh: syncConsent,
  reset: clearConsent
};

function syncConsent() {
  const value = readConsent();
  applyConsent(value);
  setupPreferences();
  if (value || privacySignalEnabled()) document.querySelector(".analytics-consent")?.remove();
  else if (!document.querySelector(".analytics-consent")) showConsentPrompt();
}

document.addEventListener("DOMContentLoaded", () => {
  observeSiteEvents();
  syncConsent();
});
window.addEventListener("storage", (event) => {
  if (event.key === CONSENT_KEY || event.key === null) syncConsent();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) syncConsent();
});
