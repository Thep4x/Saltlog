export const validId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

// A sortable timestamp and a random suffix also disambiguate simultaneous offline edits.
export function newId(previous = "") {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const time = Math.max(Date.now(), Number.parseInt(previous.slice(0, 12) || "0", 16) + 1);
  return time.toString(16).padStart(12, "0") + Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
}
