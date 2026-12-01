// Point "Back to the event" at the event the buyer came from (slug only; validated pattern).
const slug = new URLSearchParams(location.search).get("e") || "";
if (/^[a-z0-9-]{3,120}$/.test(slug)) document.getElementById("back-to-event").href = `event.html?e=${encodeURIComponent(slug)}`;
