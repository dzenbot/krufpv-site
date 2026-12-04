import { previewUser } from "./preview-user.js";
import { dateKey, addDays } from "./dates.js";
import { loadPreview, savePreview, resetPreview } from "./preview-store.js";

let seed;
let seedRequest;

async function request(resource) {
  const response = await fetch(new URL(`./data/${resource}.json`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${resource} (${response.status}).`);
  const payload = await response.json();
  if (!Array.isArray(payload.data)) throw new Error(`Invalid ${resource} response.`);
  return payload.data;
}

// Relative fixture dates keep the sample calendar useful as weeks pass.
function resolveDate(value) {
  if (!value || typeof value !== "object") return value;
  const today = new Date();
  const base = value.relativeTo === "weekStart" ? addDays(today, -(today.getDay() + 6) % 7) : today;
  return dateKey(addDays(base, value.days));
}

async function getSeed() {
  seedRequest ||= Promise.all([request("users"), request("bookings"), request("availability")])
    .then(([users, events, availability]) => {
      for (const user of users) user.expires = resolveDate(user.expires);
      for (const event of events) event.date = resolveDate(event.date);
      seed = { users, events, availability };
      return seed;
    })
    .catch((error) => {
      seedRequest = null;
      throw error;
    });
  return seedRequest;
}

// The UI consumes JSON-shaped responses through this adapter. Replace the
// fixture transport and preview persistence here when the backend is ready.
export async function getPortal() {
  return loadPreview(await getSeed());
}

export async function getUsers() {
  return { data: structuredClone((await getPortal()).state.users) };
}

export async function getBookings() {
  return { data: structuredClone((await getPortal()).state.events) };
}

// Writes are synchronous in this mock so navigation cannot drop pending edits.
export function savePortal(state, role) {
  savePreview(state, role, seed);
}

export function resetPortal(role) {
  resetPreview(role, seed);
}

// Called after the mock login succeeds; browsing pages never changes this timestamp.
export async function recordLogin() {
  const preview = await getPortal();
  const user = previewUser(preview.state.users, preview.role);
  if (user) {
    user.lastLoginAt = new Date().toISOString();
    savePortal(preview.state, preview.role);
  }
}

export async function getAvailability() {
  return { data: structuredClone((await getPortal()).state.availability) };
}
