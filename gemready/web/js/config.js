// Capacitor / native builds point at the hosted API; the web build is same-origin.
// (Its own file, not inline, so the Content Security Policy can forbid inline scripts.)
window.GEMREADY_API = window.GEMREADY_API || (location.protocol === "capacitor:" || location.hostname === "localhost" && location.port === "" ? "https://api.gemready.app" : "");
