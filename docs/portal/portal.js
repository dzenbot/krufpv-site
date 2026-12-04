import { membershipPaid, sortDirectory } from "./directory-sort.js";
import { readCertificate } from "./rpas.js";
import {
  FIELD_VENUE,
  ruleMatches,
  blockedRules,
  validateRule,
  ruleConflicts,
  unblockDate
} from "./availability.js";
import { previewUser } from "./preview-user.js";
import { hasPermission } from "./permissions.js";
import { dateKey, addDays } from "./dates.js";
import { prepareAvatar } from "./avatars.js";
import { accountPricing, recordPricing, describePricing, rentalQuote } from "./pricing.js";
import { getPortal, savePortal, resetPortal } from "./api.js";

const preview = await getPortal().catch((error) => {
  document.querySelector("#portal-content").textContent =
    "Unable to load the members area. Please refresh to try again.";
  throw error;
});
const state = preview.state;
const content = document.querySelector("#portal-content");
const dialog = document.querySelector(".portal-dialog");
const dialogContent = document.querySelector("#dialog-content");
const roleSelect = document.querySelector("#preview-role");
const dev = new URLSearchParams(location.search).get("dev") === "true";
let role = preview.role;
roleSelect.value = role;
let calendarDate = new Date();
let calendarSearch = "";
let memberSearch = "";
let memberFilter = "all";
let memberSort = { key: "access", direction: "ascending" };
let toastTimer;
let avatarUpload = 0;
let resetting = false;

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const money = (value) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(value);
const fullName = (user) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") ||
  user.legalCompanyName ||
  user.companyName ||
  "Club owner";
const userType = (user) =>
  user.isOwner
    ? "Owner"
    : { guest: "Guest", member: "Member", admin: "Admin" }[user.role] || "Member";
const profileSubtitle = (user) =>
  user.role === "guest"
    ? user.companyName || user.legalCompanyName || "Guest"
    : user.pilot || (user.isOwner ? "Owner" : user.role === "admin" ? "Admin" : "No pilot name");
const currentUser = () => previewUser(state.users, role);
const admin = () => currentUser()?.role === "admin";
const can = (permission) => admin() && hasPermission(currentUser(), permission);

const canEditProfile = (user) =>
  user.id === currentUser()?.id ||
  (can("editProfiles") && (!user.isOwner || currentUser().isOwner));
const hours = (event) => (minutes(event.end) - minutes(event.start)) / 60;
const occupied = (event) => ["approved", "pending"].includes(event.status);
const prettyDate = (value) =>
  !value
    ? "—"
    : new Date(value + "T12:00:00").toLocaleDateString("en-CA", {
        month: "short",
        day: "numeric",
        year: "numeric"
      });
function eventDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric"
  });
}
function eventTime(value) {
  return new Date(`2000-01-01T${value}:00`).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  });
}
function eventSchedule(event) {
  return `<p class="event-schedule"><span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="16" rx="1"/><path d="M8 3v4m8-4v4M4 10h16"/></svg>${eventDate(event.date)}</span><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3v4c0 3 3 4 5 5-2 1-5 2-5 5v4M17 3v4c0 3-3 4-5 5 2 1 5 2 5 5v4"/></svg>${eventTime(event.start)} – ${eventTime(event.end)}</span></p>`;
}
function lastLogin(user) {
  if (!user.lastLoginAt) return "Never logged in";
  const date = new Date(user.lastLoginAt);
  if (Number.isNaN(date.getTime())) return "Never logged in";
  const options = { timeZone: "America/Vancouver" };
  const day = new Intl.DateTimeFormat("en-CA", {
    ...options,
    year: "numeric",
    month: "short",
    day: "numeric"
  }).format(date);
  const time = new Intl.DateTimeFormat("en-CA", {
    ...options,
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
  return `<time class="login-datetime" datetime="${date.toISOString()}"><span>${escape(day)}</span><span>${escape(time)}</span></time>`;
}
function minutes(value) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}
function badge(status) {
  return `<span class="status status-${escape(status)}">${escape(status)}</span>`;
}
function avatar(user) {
  return `<span class="member-avatar">${
    user.avatar
      ? `<img src="${escape(user.avatar)}" alt="">`
      : escape(
          fullName(user)
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((word) => word[0])
            .join("")
        )
  }</span>`;
}
function heading(title) {
  return `<h1 class="sr-only">${title}</h1>`;
}
function empty(text) {
  return `<p class="portal-empty">${text}</p>`;
}
function toast(text) {
  const element = document.querySelector(".portal-toast");
  element.textContent = text;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.hidden = true;
  }, 4000);
}
function openDialog(title, body, variant = "") {
  dialog.classList.remove("event-photo-dialog");
  dialog.classList.toggle("delete-account-dialog", variant === "delete-account");
  dialog.classList.toggle("multigp-connect-dialog", variant === "multigp-connect");
  dialog.classList.toggle("booking-details-dialog", variant === "booking-details");
  dialogContent.innerHTML = `<h2 id="dialog-title">${escape(title)}</h2>${body}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function memberStatus(user) {
  return user.status;
}
// Pending slots remain reserved without exposing request details to other users.
function limitedEventDetails(event) {
  return event.status === "pending" && !can("bookings") && event.owner !== currentUser().id;
}
function eventTitle(event) {
  return limitedEventDetails(event) ? "Pending booking" : event.name;
}
function eventSearchText(event) {
  const renter = state.users.find((user) => user.id === event.owner);
  const details = limitedEventDetails(event)
    ? ""
    : `${event.notes || ""} ${renter?.companyName || renter?.legalCompanyName || ""}`;
  return `${eventTitle(event)} ${details} ${event.date}`.toLowerCase();
}
function eventList(events) {
  return events.length
    ? `<div class="event-list">${events.map((event) => `<button class="event-summary" data-event="${escape(event.id)}"><span><strong>${escape(eventTitle(event))}</strong><small>${eventDate(event.date)} · ${eventTime(event.start)} – ${eventTime(event.end)}</small></span>${badge(event.status)}</button>`).join("")}</div>`
    : empty("Nothing scheduled yet.");
}

function dashboard() {
  const user = currentUser();
  const upcoming = state.events
    .filter(
      (event) =>
        (event.status === "approved" ||
          (event.status === "pending" && (can("bookings") || event.owner === user.id)) ||
          (event.status === "unapproved" && can("bookings"))) &&
        event.date >= dateKey(new Date())
    )
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const expired = Boolean(user.expires && user.expires < dateKey(new Date()));
  const promoCode = user.pilot && user.multigpId ? `${user.pilot}${user.multigpId}` : "—";
  const card =
    user.type === "member"
      ? `<article class="membership-card"><div class="card-top"><span class="card-label">Membership card</span></div><img class="card-symbol" src="../img/chapter-headshot.png" alt=""><h2>${escape(fullName(user))}</h2><p class="pilot-call">${escape(user.pilot || (user.isOwner ? "Owner" : "Club member"))}</p><div class="card-dates"><span>Member since<strong>${prettyDate(user.joined)}</strong></span><span><span class="${expired ? "card-expired" : ""}">${expired ? "Expired on" : "Expires"}</span><strong>${prettyDate(user.expires)}</strong>${expired ? '<button class="text-action card-renew" data-action="renew">Renew membership here</button>' : ""}</span></div><div class="card-promo">MultiGP Promo Code<strong>${escape(promoCode)}</strong></div></article>`
      : `<article class="membership-card guest-access-card"><div class="card-top"><span class="card-label">Guest Access Card</span></div><h2>${escape(fullName(user))}</h2><p class="pilot-call">${escape(user.companyName || user.legalCompanyName || "")}</p><div class="card-dates"><span>Rental price<strong>${escape(describePricing(accountPricing(user)))}</strong></span></div></article>`;
  content.innerHTML =
    heading(
      admin() ? "Dashboard" : `Welcome back, ${escape(user.firstName)}.`,
      "Your club, your flying, your next session."
    ) +
    `<div class="dashboard-grid"><div class="dashboard-checklist">${hasPermission(user, "waiverRequired") && !user.waiver ? `<article class="portal-card"><div class="card-top"><h2>Liability Waiver</h2>${badge(user.waiver ? "signed" : "required")}</div><p>${user.waiver ? '<button class="text-action inline-action" data-action="waiver">View your signed waiver</button> on file.' : '<button class="text-action inline-action" data-action="waiver">Review and Sign</button> before using the club field.'}</p></article>` : ""}${hasPermission(user, "rpasRequired") && !(user.rpas?.type && user.rpas?.issueDate && user.rpas?.accountNumber) ? `<article class="portal-card"><div class="card-top"><h2>RPAS Certification</h2>${badge(user.rpas ? "provided" : "required")}</div><p><button class="text-action inline-action" data-rpas-user="${user.id}">${user.rpas ? "View certificate details" : "Upload your certificate"}</button> from Transport Canada.</p></article>` : ""}${hasPermission(user, "multigpRequired") && !user.multigp ? `<article class="portal-card"><div class="card-top"><h2>MultiGP Integration</h2>${badge(user.multigp ? "connected" : "required")}</div><p>${user.multigp ? `<button class="text-action inline-action" data-action="connect">Manage your MultiGP account</button> · ${escape(user.multigp)}` : '<button class="text-action inline-action" data-action="connect">Connect with MultiGP</button> to complete your membership.'}</p></article>` : ""}</div>${card}</div><div class="portal-section-title"><h2>Coming up</h2><a href="calendar.html?dev=true">View calendar</a></div>${eventList(upcoming.slice(0, 5))}`;
  if (can("bookings")) {
    content.innerHTML += `<div class="portal-section-title"><h2>Pending booking requests</h2></div>${eventList(state.events.filter((event) => ["pending", "unapproved"].includes(event.status)))}`;
  }
  if (can("applications") && can("viewProfiles")) {
    content.innerHTML += `<div class="portal-section-title"><h2>Membership applications</h2>${hasPermission(user, "directory") ? '<a href="members.html?dev=true">Review members</a>' : ""}</div>${memberRows(state.users.filter((person) => person.status === "pending"))}`;
  }
}

function memberRows(users) {
  return users.length
    ? `<div class="member-list">${users.map((user) => `<button class="member-row" data-member="${escape(user.id)}">${avatar(user)}<span class="member-identity"><strong>${escape(fullName(user))}</strong><small>${escape(profileSubtitle(user))}</small></span><span class="member-expiry">${user.isOwner ? "Owner" : user.type === "member" ? (user.expires ? `Expires ${prettyDate(user.expires)}` : "") : "Field rentals"}</span>${badge(memberStatus(user))}</button>`).join("")}</div>`
    : empty("No matching members.");
}
function requirementMark(value, applicable = true) {
  if (!applicable) return '<span class="requirement-na">N/A</span>';
  return `<span class="requirement-mark ${value ? "is-complete" : "is-incomplete"}" role="img" aria-label="${value ? "Yes" : "No"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${value ? "M5 12.5 9.5 17 19 7" : "m7 7 10 10M17 7 7 17"}"/></svg></span>`;
}

function userDirectory(users) {
  const sortHeader = (key, label, className = "") => {
    const selected = memberSort.key === key;
    const order = selected ? memberSort.direction : "none";
    return `<th scope="col" class="${className}" aria-sort="${order}"><button class="directory-sort" data-directory-sort="${key}">${label}${selected ? `<span aria-hidden="true">${order === "ascending" ? "↑" : "↓"}</span>` : ""}</button></th>`;
  };
  const rows = memberSort.key ? sortDirectory(users, memberSort.key, memberSort.direction) : users;
  return `<div class="directory-scroll"><table class="directory-table">
    <thead><tr>${sortHeader("name", `<span class="directory-count" role="status">${users.length} ${users.length === 1 ? "user" : "users"}</span><span class="sr-only">Sort by name</span>`)}${admin() ? sortHeader("rpas", "RPAS Certified", "directory-rpas") + sortHeader("waiver", "Waiver signed") + sortHeader("membership", "Membership Paid") + sortHeader("lastLogin", "Last login", "directory-last-login") + sortHeader("access", "Access", "directory-status") : ""}</tr></thead>
    <tbody>${
      rows
        .map((user) => {
          const canOpenProfile = can("viewProfiles") || user.id === currentUser().id;
          const feesWaived = hasPermission(user, "membershipFeeWaived");
          const isMember = ["member", "admin"].includes(user.role);
          const paid = membershipPaid(user);
          return `<tr ${canOpenProfile ? `data-member-row="${user.id}"` : ""}>
        <td>${canOpenProfile ? `<button class="directory-user" data-member="${user.id}">` : '<div class="directory-user">'}${avatar(user)}<span class="member-identity"><strong>${escape(fullName(user))}${user.pilot || user.companyName || user.legalCompanyName ? `<span class="directory-alias"> · ${escape(user.pilot || user.companyName || user.legalCompanyName)}</span>` : ""}</strong><small>${escape([user.companyRole, userType(user)].filter(Boolean).join(" · "))}</small></span>${canOpenProfile ? "</button>" : "</div>"}</td>
        ${admin() ? `<td class="directory-rpas">${requirementMark(Boolean(user.rpas?.type && user.rpas?.issueDate && user.rpas?.accountNumber), hasPermission(user, "rpasRequired"))}</td><td>${requirementMark(user.waiver, hasPermission(user, "waiverRequired"))}</td><td>${requirementMark(paid, isMember || feesWaived)}</td><td class="directory-last-login">${lastLogin(user)}</td>` : ""}
        ${admin() ? `<td class="directory-status">${badge(memberStatus(user))}</td>` : ""}
      </tr>`;
        })
        .join("") || `<tr><td colspan="${admin() ? 6 : 1}">${empty("No users found.")}</td></tr>`
    }</tbody>
  </table></div>`;
}

function members() {
  const matches = state.users.filter((user) => {
    if (!admin()) return user.status === "active";
    const matchesType =
      memberFilter === "all" ||
      (memberFilter === "member" ? ["member", "admin"].includes(user.role) : user.role === "guest");
    const text = `${fullName(user)} ${profileSubtitle(user)} ${user.legalCompanyName || ""} ${admin() ? user.email : ""}`;
    return matchesType && text.toLowerCase().includes(memberSearch.trim().toLowerCase());
  });
  content.innerHTML =
    heading("Members") +
    `
    ${
      admin()
        ? `<div class="directory-toolbar club-form">
      <div class="filter-buttons" role="group" aria-label="User type">
        ${[
          ["all", "All"],
          ["member", "Members"],
          ["guest", "Guests"]
        ]
          .map(
            ([key, label]) =>
              `<button class="compact-button" data-filter="${key}" aria-pressed="${memberFilter === key}">${label}</button>`
          )
          .join("")}
      </div>
      <div class="directory-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
        <input type="search" id="member-search" aria-label="Search user" placeholder="Search user" value="${escape(memberSearch)}">
      </div>
      ${can("guests") ? '<button class="button directory-add-guest" data-action="create-user">New Guest</button>' : ""}
    </div>`
        : ""
    }
    ${userDirectory(matches)}`;
}

function rentalHistory(user) {
  const bookings = state.events
    .filter((event) => event.owner === user.id && event.kind === "rental")
    .sort((a, b) => b.date.localeCompare(a.date));

  if (!bookings.length) return empty("No bookings yet.");

  return `<div class="rental-history">${bookings
    .map((event) => {
      let label = "Pending approval";
      let style = "pending";
      if (["declined", "unapproved"].includes(event.status)) {
        label = event.status === "unapproved" ? "Unapproved" : "Declined";
        style = event.status;
      } else if (event.status === "approved") {
        label = "Approved";
        style = "approved";
      }
      return `<div class="rental-history-row">
      <button class="booking-history-detail" data-event="${event.id}">
        <strong>${escape(eventTitle(event))}</strong>
        <small>${eventDate(event.date)} · ${eventTime(event.start)} – ${eventTime(event.end)} · ${money(rentalQuote(hours(event), recordPricing(event)).total)} CAD</small>
      </button>
      <span class="status status-${style}">${label}</span>

    </div>`;
    })
    .join("")}</div>`;
}

function pricingFields(pricing, enabled = true) {
  const disabled = enabled ? "" : "disabled";
  const number = (name, label, value, min = 0, max = "") =>
    `<label>${label}<input type="number" name="${name}" min="${min}" ${max ? `max="${max}"` : ""} step="1" required value="${value}" ${disabled}></label>`;
  return `<label>Rate structure<select name="pricingType" ${disabled}>
    ${[
      ["hourly", "Flat hourly"],
      ["tiered", "Tiered hourly"],
      ["daily", "Daily"]
    ]
      .map(
        ([value, label]) =>
          `<option value="${value}" ${pricing.type === value ? "selected" : ""}>${label}</option>`
      )
      .join("")}
    </select></label>
    ${
      pricing.type === "hourly"
        ? number("hourlyRate", "Hourly rate (CAD)", pricing.hourlyRate)
        : pricing.type === "daily"
          ? number("dailyRate", "Daily rate (CAD)", pricing.dailyRate)
          : number("initialHours", "First tier of Hours", pricing.initialHours, 1, 6) +
            number("initialRate", "First Tier Rate (CAD / hour)", pricing.initialRate) +
            number("additionalRate", "Second Tier Rate (CAD / hour)", pricing.additionalRate)
    }
`;
}

const profileTabs = new Map();

function openUserProfile(userId, tab = "overview") {
  if (dev) savePortal(state, role);
  const url = new URL("profile.html", window.location.href);
  if (dev) url.searchParams.set("dev", "true");
  url.searchParams.set("user", userId);
  url.searchParams.set("tab", tab);
  const source = document.body.dataset.view;
  url.searchParams.set("from", source === "index" ? "index" : "members");
  window.location.assign(url);
}

function selectedProfileUser() {
  const id = new URLSearchParams(location.search).get("user");
  if (!id) return currentUser();
  if (!can("viewProfiles") && id !== currentUser().id) return null;
  return state.users.find((user) => user.id === id);
}

function profile(user = selectedProfileUser()) {
  if (!user) {
    content.innerHTML = empty("This profile is unavailable.");
    return;
  }
  const isAdmin = admin();
  const own = user.id === currentUser().id;
  const membershipAvailable = user.type === "member" || hasPermission(user, "becomeMember");
  const showPermissions = currentUser().isOwner || (own && user.role === "admin");
  const tabs =
    user.status === "pending"
      ? [
          "Personal Info",
          ...(isAdmin ? ["FPV Experience"] : []),
          ...(showPermissions ? ["Permissions"] : [])
        ]
      : [
          ...(membershipAvailable
            ? ["Overview"]
            : hasPermission(user, "waiverRequired") ||
                hasPermission(user, "rpasRequired") ||
                hasPermission(user, "multigpRequired")
              ? ["Overview"]
              : []),
          ...(hasPermission(user, "rentalBookings") ||
          state.events.some((event) => event.owner === user.id && event.kind === "rental")
            ? ["Rentals"]
            : []),
          "Personal Info",
          ...(showPermissions ? ["Permissions"] : [])
        ];
  const params = new URLSearchParams(location.search);
  const requestedTab = {
    overview: "Overview",
    membership: "Overview",
    "field-access": "Overview",
    rentals: "Rentals",
    "personal-info": "Personal Info",
    "fpv-experience": "FPV Experience",
    permissions: "Permissions",
    info: "Personal Info"
  }[params.get("tab")];
  let activeTab = profileTabs.get(user.id) || requestedTab || "Overview";
  if (!tabs.includes(activeTab)) activeTab = tabs[0];
  profileTabs.set(user.id, activeTab);

  const membershipComplete =
    user.type === "member" &&
    user.status === "active" &&
    user.expires >= dateKey(new Date()) &&
    membershipPaid(user);
  const completedMark = (complete) => (complete ? requirementMark(true) : "");
  const rpasComplete = Boolean(user.rpas?.type && user.rpas?.issueDate && user.rpas?.accountNumber);
  const membership = `
    ${
      membershipAvailable
        ? `<div class="profile-section membership-overview">
      <h3>Membership</h3>
      <p class="overview-detail membership-dates">${completedMark(membershipComplete)}${
        user.type === "member"
          ? `Renewed ${user.membershipRenewedAt ? prettyDate(user.membershipRenewedAt) : "—"} · ${user.expires && user.expires < dateKey(new Date()) ? "Expired" : "Expires"} ${prettyDate(user.expires)}`
          : "Guest account · No club membership"
      }</p>
      ${user.type === "member" && !hasPermission(user, "membershipFeeWaived") ? `<button class="text-action" data-membership-invoice="${user.id}">View invoice</button>` : ""}
      ${hasPermission(user, "membershipFeeWaived") ? '<p class="muted">Membership · No membership fees charged.</p>' : own && user.type === "member" ? '<button class="text-action" data-action="renew">Renew membership</button>' : ""}
    </div>`
        : ""
    }
    ${
      hasPermission(user, "waiverRequired")
        ? `<div class="profile-section">
      <h3>Liability waiver</h3><p class="overview-detail">${completedMark(user.waiver)}${user.waiver ? `Signed ${user.waiverSignedAt ? prettyDate(user.waiverSignedAt) : "· Date not recorded"}` : "Not signed"}</p>
      ${own ? `<button class="text-action" data-action="waiver">${user.waiver ? "View waiver" : "Review waiver"}</button>` : ""}
    </div>`
        : ""
    }
    ${
      hasPermission(user, "rpasRequired")
        ? `<div class="profile-section">
      <h3>Transport Canada RPAS certification</h3>
      <p class="overview-detail">${completedMark(rpasComplete)}${user.rpas ? `${escape(user.rpas.type)}${user.rpas.issueDate ? ` · Issued ${prettyDate(user.rpas.issueDate)}` : ""}` : "Certificate required"}</p>
      <button class="text-action" data-rpas-user="${user.id}">${user.rpas ? "View certificate details" : "Upload your certificate"}</button>
    </div>`
        : ""
    }
    ${
      hasPermission(user, "multigpRequired")
        ? `<div class="profile-section">
      <h3>MultiGP account</h3><p class="overview-detail">${completedMark(Boolean(user.multigp))}${escape(user.multigp || "Not connected")}</p>
      ${own ? '<button class="text-action" data-action="connect">Manage MultiGP connection</button>' : ""}
    </div>`
        : ""
    }`;

  const rentalSettings =
    hasPermission(user, "rentalBookings") &&
    can("rates") &&
    (!user.isOwner || currentUser().isOwner)
      ? `<div class="profile-section">
    <form class="club-form rental-settings" data-rental="${user.id}">
      ${pricingFields(accountPricing(user))}
    </form></div>`
      : "";

  const rentalSummary =
    !isAdmin && hasPermission(user, "rentalBookings") && !user.isOwner
      ? `
    <div class="rental-rate rental-${accountPricing(user).type}"><span>Your rental pricing</span><strong>${escape(describePricing(accountPricing(user)))}</strong></div>
    <p class="muted">Existing bookings retain the rate quoted when requested.</p>
    ${own && hasPermission(user, "rentalBookings") ? '<a href="calendar.html?dev=true" class="text-action">Request a booking</a>' : ""}`
      : "";

  const rentalAccessNotice =
    !isAdmin && !hasPermission(user, "rentalBookings")
      ? '<p class="muted rental-access-notice">Rental bookings are not allowed on this account.</p>'
      : "";
  const rentals =
    rentalAccessNotice +
    rentalSettings +
    rentalSummary +
    `<h3 class="rental-history-title">Booking history</h3>${rentalHistory(user)}`;

  const personal = `<form class="club-form profile-form" data-profile="${user.id}">
    <div class="profile-fields">${[
      ["firstName", "First name"],
      ["lastName", "Last name"],
      ["email", "Email"],
      ["phone", "Phone number"],
      ...(user.role !== "guest" ? [["dob", "Date of birth"]] : []),
      ["occupation", "Occupation"],
      ["city", "City"]
    ]
      .map(
        ([name, label]) =>
          `<label>${label}<input name="${name}" type="${name === "email" ? "email" : name === "dob" ? "date" : name === "phone" ? "tel" : "text"}" value="${escape(user[name])}" ${["firstName", "lastName", "email"].includes(name) ? "required" : ""}></label>`
      )
      .join("")}</div>
    ${
      user.role !== "guest"
        ? `<div class="profile-fields company-fields">
      <label>Pilot name<input name="pilot" value="${escape(user.pilot)}"></label>
      <label>MultiGP ID<input name="multigpId" inputmode="numeric" pattern="[0-9]+" value="${escape(user.multigpId)}" ${isAdmin ? "" : "readonly"}></label>
    </div>`
        : ""
    }
    ${
      user.role === "guest" ||
      hasPermission(user, "rentalBookings") ||
      user.companyName ||
      user.legalCompanyName
        ? `<div class="profile-fields company-fields">
      <label>Company Name (Legal)<input name="legalCompanyName" value="${escape(user.legalCompanyName)}" placeholder="Optional"></label>
      <label>DBA<input name="companyName" value="${escape(user.companyName)}" placeholder="Optional"></label>
      <label data-company-role ${user.companyName || user.legalCompanyName ? "" : "hidden"}>Role<input name="companyRole" value="${escape(user.companyRole)}" placeholder="Optional"></label>
    </div>`
        : ""
    }
  </form>
  `;
  const applicationExperience = `<dl class="application-experience">${[
    ["FPV experience", user.experience],
    ["Flying DIY FPV quads", user.flying],
    ["Building DIY FPV quads", user.building],
    ["FPV race attendance", user.racing],
    ["Transport Canada certificate", user.certificate],
    ["Equipment", user.equipment],
    ["Radio and TX module", user.radio],
    ["Goggles", user.goggles],
    ["Interests", user.interests],
    ["Anything else", user.notes]
  ]
    .map(
      ([label, value]) =>
        `<div${label === "Anything else" ? ' class="application-notes"' : ""}><dt>${label}</dt><dd>${escape(value || "Not provided")}</dd></div>`
    )
    .join("")}</dl>`;
  const editablePermissions = Boolean(currentUser().isOwner);
  const adminPermissionItems = [
    ["directory", "View the member directory"],
    ["viewProfiles", "View user profiles"],
    ["editProfiles", "Edit user profiles"],
    ["guests", "Add guests"],
    ["applications", "Review membership applications"],
    ["activation", "Activate and deactivate users"],
    ["rates", "Set rental rates"],
    ["events", "Create club events and rental bookings"],
    ["availability", "Manage field availability"],
    ["bookings", "Review, edit, approve and decline booking requests"],
    ["bookingRates", "Override rates for individual bookings"],
    ["roles", "Promote and demote users"],
    ["deleteUsers", "Delete user accounts"]
  ];
  const permissionItems = [
    ...(user.role === "admin" ? [["membershipFeeWaived", "Membership fees waived"]] : []),
    ["waiverRequired", "Required to sign waiver"],
    ["rpasRequired", "Required to provide RPAS certification"],
    ["multigpRequired", "Required to link MultiGP account"],
    ...(user.role === "admin"
      ? adminPermissionItems
      : [
          ["directory", "View the member directory"],
          ["rentalBookings", "Create rental bookings"],
          ...(user.type !== "member" ? [["becomeMember", "Can become member"]] : [])
        ])
  ];
  const permissions = `<div class="profile-permissions ${editablePermissions ? "" : "permissions-readonly"}">${permissionItems
    .map(([key, label]) => {
      const allowed = hasPermission(user, key);
      return `<label class="permission-item"><input type="checkbox" data-permission="${key}" data-user="${user.id}" ${allowed ? "checked" : ""} ${editablePermissions ? "" : "disabled"}>${label}</label>`;
    })
    .join("")}</div>`;
  const ownerControls = currentUser().isOwner;
  const adminActions =
    isAdmin && !own && !user.isOwner
      ? `<div class="admin-actions">${
          user.status === "pending"
            ? can("applications")
              ? `<button class="button" data-membership="accept" data-user="${user.id}">Accept</button><button class="button danger-button" data-membership="reject" data-user="${user.id}">Reject</button>`
              : ""
            : `${(!user.applicationRejected || currentUser().isOwner) && can("activation") ? `<button class="${user.status === "active" ? "danger-button" : "secondary-button"}" data-toggle-user="${user.id}">${user.status === "active" ? "Deactivate" : "Activate"}</button>` : ""}${can("deleteUsers") && user.status === "inactive" ? `<button class="danger-button" data-delete-user="${user.id}">Delete</button>` : ""}`
        }</div>`
      : "";
  const photoControls = canEditProfile(user)
    ? `<div class="profile-photo-actions">
    <input class="sr-only" id="profile-photo" aria-label="Upload profile photo" tabindex="-1" type="file" accept="image/jpeg,image/png,image/webp" data-avatar-user="${user.id}">
  </div>`
    : "";
  const profileAvatar = canEditProfile(user)
    ? `<button class="avatar-upload" type="button" data-upload-avatar aria-label="Change profile photo" title="Change profile photo">${avatar(user)}</button>`
    : avatar(user);
  const accountActions =
    own || ownerControls || can("roles")
      ? `<div class="profile-account-actions">${own || ownerControls ? '<button class="compact-button" data-action="change-password">Change Password</button>' : ""}${can("roles") && !user.isOwner && user.status !== "pending" && !user.applicationRejected ? `<button class="compact-button" data-change-role="${user.id}">Change Role</button>` : ""}${own ? '<button class="compact-button" data-action="sign-out">Sign Out</button>' : ""}</div>`
      : badge(memberStatus(user));
  const details = `<div class="profile-intro"><div class="profile-photo">${profileAvatar}${photoControls}</div><div><h2>${escape(fullName(user))}</h2><p>${escape(userType(user))}</p></div><div class="profile-account-status">${accountActions}${isAdmin ? `<p class="profile-last-login"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3v4c0 3 3 4 5 5-2 1-5 2-5 5v4M17 3v4c0 3-3 4-5 5 2 1 5 2 5 5v4"/></svg><span>Last login: ${lastLogin(user)}</span></p>` : ""}</div></div>
    ${tabs.includes("Rentals") ? "" : rentalAccessNotice}
    ${
      tabs.length > 1
        ? `<div class="profile-tabs" role="tablist" aria-label="Profile sections">${tabs
            .map((tab) => {
              const key = tab.toLowerCase().replaceAll(" ", "-");
              return `<button role="tab" id="tab-${user.id}-${key}" aria-controls="panel-${user.id}-${key}" aria-selected="${activeTab === tab}" tabindex="${activeTab === tab ? 0 : -1}" data-profile-tab="${tab}" data-user="${user.id}">${tab}</button>`;
            })
            .join("")}</div>`
        : ""
    }
    ${tabs
      .map((tab) => {
        const key = tab.toLowerCase().replaceAll(" ", "-");
        return `<section class="profile-tab-panel" ${tabs.length > 1 ? `role="tabpanel" aria-labelledby="tab-${user.id}-${key}"` : 'role="region" aria-label="Personal information"'} id="panel-${user.id}-${key}" ${activeTab !== tab ? "hidden" : ""}>${tab === "Overview" ? membership : tab === "Rentals" ? rentals : tab === "Permissions" ? permissions : tab === "FPV Experience" ? applicationExperience + adminActions : personal + adminActions}</section>`;
      })
      .join("")}`;
  const source = params.get("from");
  const backLink = ["members", "index", "calendar"].includes(source)
    ? `<a class="text-action profile-back" href="${source}.html?dev=true">← Back to ${source === "members" ? "Members" : source === "calendar" ? "Calendar" : "Dashboard"}</a>`
    : "";
  content.innerHTML =
    heading("Profile") +
    backLink +
    `<article class="portal-card profile-card">${details}</article>`;
  if (!canEditProfile(user)) {
    content
      .querySelectorAll("[data-profile] input, [data-profile] select, [data-profile] textarea")
      .forEach((input) => {
        input.disabled = true;
      });
  }
  const multigpId = content.querySelector('[name="multigpId"]');
  if (multigpId && isAdmin && (!user.isOwner || currentUser().isOwner)) {
    multigpId.disabled = false;
  }
}

function calendarSettings(editId = null) {
  if (!can("availability")) return;
  const rule = state.availability.find((entry) => entry.id === editId);
  const weekdays = [
    [1, "Mon"],
    [2, "Tue"],
    [3, "Wed"],
    [4, "Thu"],
    [5, "Fri"],
    [6, "Sat"],
    [0, "Sun"]
  ];
  const describeRule = (item) =>
    item.type === "single"
      ? eventDate(item.startDate)
      : item.type === "range"
        ? `${eventDate(item.startDate)} – ${eventDate(item.endDate)}`
        : `${weekdays
            .filter(([day]) => item.weekdays.includes(day))
            .map(([, label]) => label)
            .join(
              ", "
            )} · From ${eventDate(item.startDate)}${item.endDate ? ` to ${eventDate(item.endDate)}` : " · No end date"}`;
  openDialog(
    "Calendar Settings",
    `<div class="profile-tabs" role="tablist" aria-label="Calendar settings"><button role="tab" id="availability-tab" aria-selected="true" aria-controls="availability-panel">Availability</button><button role="tab" aria-selected="false" disabled>Settings</button></div>
    <section id="availability-panel" role="tabpanel" aria-labelledby="availability-tab"><p class="muted">KwadsRUs outdoor club field · Pitt Meadows</p>
    <form id="availability-form" class="club-form portal-form">
      <label>Block dates<select name="type"><option value="single">Single day</option><option value="range">Date range</option><option value="recurring">Recurring weekdays</option></select></label>
      <div class="profile-fields"><label>Start date<input type="date" name="startDate" value="${rule?.startDate || dateKey(new Date())}" required></label><label data-end-date>End date<input type="date" name="endDate" value="${rule?.endDate || ""}"></label></div>
      <div data-recurring hidden><div class="availability-weekdays">${weekdays.map(([value, label]) => `<label class="check"><input type="checkbox" name="weekday" value="${value}" ${rule?.weekdays?.includes(value) ? "checked" : ""}>${label}</label>`).join("")}</div><label class="check"><input type="checkbox" name="noEnd" ${!rule?.endDate ? "checked" : ""}>No end date</label></div>
      <label>Reason<input name="reason" maxlength="120" placeholder="Club use, maintenance…" value="${escape(rule?.reason || "")}" required></label>
      <p class="form-error" role="alert"></p><div class="availability-conflicts" hidden></div>
      <div class="booking-save-actions">${rule ? `<button type="button" class="secondary-button" data-calendar-settings>Cancel</button>` : ""}<button type="submit" class="button">${rule ? "Save" : "Add Block"}</button></div>
    </form>
    <h3 class="availability-list-title">Availability rules</h3><div class="availability-rules">${state.availability.length ? state.availability.map((item) => `<article class="availability-rule"><div><strong>${escape(item.reason)}</strong><p class="muted">${escape(describeRule(item))}</p></div><div class="availability-rule-actions"><button class="compact-button" data-edit-availability="${item.id}">Edit</button><button class="compact-button availability-remove" data-delete-availability="${item.id}">Delete</button></div></article>`).join("") : '<p class="muted">No blocked dates.</p>'}</div></section>`
  );
  const form = dialogContent.querySelector("#availability-form");
  form.elements.type.value = rule?.type || "single";
  const conflictsPanel = form.querySelector(".availability-conflicts");
  function updateFields() {
    const recurring = form.elements.type.value === "recurring";
    const showEnd =
      form.elements.type.value === "range" || (recurring && !form.elements.noEnd.checked);
    form.querySelector("[data-recurring]").hidden = !recurring;
    form.querySelector("[data-end-date]").hidden = !showEnd;
    form.elements.endDate.required = showEnd;
    form.elements.endDate.disabled = !showEnd;
    if (form.elements.type.value === "single") form.elements.endDate.value = "";
  }
  form.addEventListener("input", (event) => {
    if (event.target.name !== "acknowledge") {
      conflictsPanel.hidden = true;
      conflictsPanel.innerHTML = "";
    }
    updateFields();
  });
  updateFields();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!can("availability")) return;
    const type = form.elements.type.value;
    const value = {
      id: rule?.id || crypto.randomUUID(),
      createdBy: rule?.createdBy || currentUser().id,
      createdByName: rule?.createdByName || fullName(currentUser()),
      createdByIsOwner: rule?.createdByIsOwner ?? Boolean(currentUser().isOwner),
      createdByCompany:
        rule?.createdByCompany || currentUser().companyName || currentUser().legalCompanyName || "",
      venueId: rule?.venueId || FIELD_VENUE,
      type,
      startDate: form.elements.startDate.value,
      endDate:
        type === "single"
          ? form.elements.startDate.value
          : form.elements.endDate.disabled
            ? null
            : form.elements.endDate.value,
      excludedDates: rule?.excludedDates || [],
      weekdays: [...form.querySelectorAll('[name="weekday"]:checked')].map((input) =>
        Number(input.value)
      ),
      reason: form.elements.reason.value.trim()
    };
    const error = validateRule(value);
    form.querySelector(".form-error").textContent = error;
    if (error) return;
    const conflicts = ruleConflicts(value, state.events, dateKey(new Date()));
    if (conflicts.length && !form.querySelector('[name="acknowledge"]:checked')) {
      conflictsPanel.hidden = false;
      conflictsPanel.innerHTML = `<p><strong>${conflicts.length} existing booking${conflicts.length === 1 ? " falls" : "s fall"} within this block.</strong></p><ul>${conflicts.map((entry) => `<li>${escape(entry.name)} · ${eventDate(entry.date)} · ${entry.start}–${entry.end}</li>`).join("")}</ul><label class="check"><input type="checkbox" name="acknowledge">Keep these bookings and save the availability rule.</label>`;
      return;
    }
    const index = state.availability.findIndex((item) => item.id === value.id);
    if (index < 0) state.availability.push(value);
    else state.availability[index] = value;
    savePortal(state, role);
    render();
    calendarSettings();
  });
}

function calendar() {
  const label = calendarDate.toLocaleDateString("en-CA", { month: "long", year: "numeric" });
  const query = calendarSearch.trim().toLowerCase();
  const canBook =
    currentUser().status === "active" &&
    (admin() ? can("events") : hasPermission(currentUser(), "rentalBookings"));
  const results = query
    ? eventList(
        state.events
          .filter(
            (event) =>
              (occupied(event) || (can("bookings") && event.status === "unapproved")) &&
              eventSearchText(event).includes(query)
          )
          .sort((a, b) => a.date.localeCompare(b.date))
      )
    : monthGrid();
  content.innerHTML =
    heading("Club calendar") +
    `
    <div class="calendar-toolbar club-form">
      <div class="directory-search calendar-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
        <input type="search" id="calendar-search" aria-label="Search events" value="${escape(calendarSearch)}" placeholder="Search events">
      </div>
      <div class="calendar-navigation">
        <button class="calendar-arrow" data-calendar="previous" aria-label="Previous month"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
        <h2>${label}</h2>
        <button class="calendar-arrow" data-calendar="next" aria-label="Next month"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>
      </div>
      <div class="calendar-create">${canBook ? '<button class="button" data-action="new-booking">New Booking</button>' : ""}</div>
    </div>
    ${results}
    ${can("availability") ? '<div class="calendar-footer-actions"><button class="secondary-button" data-calendar-settings>Settings</button></div>' : ""}`;
}
function eventBlock(event) {
  const renter = state.users.find((user) => user.id === event.owner);
  const company = !limitedEventDetails(event) && (renter?.companyName || renter?.legalCompanyName);
  return `<button class="calendar-event event-${event.kind} event-${event.status}" data-event="${event.id}"><strong>${escape(eventTitle(event))}</strong>${company ? `<span class="calendar-event-company">${escape(company)}</span>` : ""}<small class="calendar-event-time"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3v4c0 3 3 4 5 5-2 1-5 2-5 5v4M17 3v4c0 3-3 4-5 5 2 1 5 2 5 5v4"/></svg><span>${event.start}–${event.end}${event.status === "pending" ? " · Pending" : ""}</span></small></button>`;
}
function blockCreator(rule) {
  const creator = state.users.find((user) => user.id === rule.createdBy);
  if (creator?.isOwner || rule.createdByIsOwner) {
    return creator?.companyName || rule.createdByCompany || creator?.legalCompanyName || "KwadsRUs";
  }
  return creator ? fullName(creator) : rule.createdByName || "Club administration";
}
function monthGrid() {
  const first = new Date(calendarDate.getFullYear(), calendarDate.getMonth(), 1);
  const start = addDays(first, -(first.getDay() + 6) % 7);
  return `<div class="calendar-scroll"><div class="month-grid">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => `<div class="month-weekday">${day}</div>`).join("")}${Array.from(
    { length: 42 },
    (_, i) => {
      const day = addDays(start, i);
      const date = dateKey(day);
      const hasClubEvent = state.events.some(
        (event) =>
          event.date === date &&
          event.kind === "club" &&
          event.status === "approved" &&
          (event.venueId || FIELD_VENUE) === FIELD_VENUE
      );
      const closures = hasClubEvent ? [] : blockedRules(state.availability, date);
      // Keep the scheduled closure's day-number treatment when a club event replaces its card.
      const scheduledBlock = state.availability.some((rule) =>
        ruleMatches({ ...rule, excludedDates: [] }, date)
      );
      return `<div class="month-day ${scheduledBlock ? "day-blocked" : ""} ${day.getMonth() !== calendarDate.getMonth() ? "outside-month" : ""}"><button class="day-number" data-date="${date}" aria-label="Book ${date}">${day.getDate()}</button>${closures.map((rule) => `<div class="calendar-event calendar-block"><strong>${escape(rule.reason)}</strong><span class="calendar-event-company">${escape(blockCreator(rule))}</span><small class="calendar-event-time"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="1"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg><span>Unavailable</span></small></div>`).join("")}${state.events
        .filter((event) => event.date === date && occupied(event))
        .map((event) => eventBlock(event))
        .join("")}</div>`;
    }
  ).join("")}</div></div>`;
}

function bookingQuote(pricing, duration) {
  return `Quote:<ul><li>${escape(describePricing(pricing))}</li><li>Total of hours: ${duration}</li><li>Estimated rental: ${money(rentalQuote(duration, pricing).total)} CAD${!admin() ? ' <small class="quote-tax-note">· No GST is charged</small>' : ""}</li></ul>`;
}

function ownsBooking(booking) {
  return booking && booking.owner === currentUser()?.id && booking.kind === "rental";
}
function bookingHasEnded(booking, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Vancouver",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value])
  );
  const current = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  return `${booking.date}T${booking.end}` <= current;
}
function canUnapproveBooking(booking) {
  return (
    booking &&
    occupied(booking) &&
    !(booking.status === "approved" && bookingHasEnded(booking)) &&
    (can("bookings") || (!admin() && ownsBooking(booking)))
  );
}
function canEditBooking(booking) {
  return (
    booking &&
    ["pending", "approved", "unapproved"].includes(booking.status) &&
    !(booking.status === "approved" && bookingHasEnded(booking) && !can("bookings")) &&
    (can("bookings") || (!admin() && ownsBooking(booking) && currentUser().status === "active"))
  );
}
function canDeleteBooking(booking) {
  return (
    booking &&
    (booking.status === "unapproved" ||
      (booking.status === "approved" && bookingHasEnded(booking))) &&
    (can("bookings") || (!admin() && ownsBooking(booking)))
  );
}

function bookingActions(event) {
  const manage = can("bookings");
  const own = !admin() && ownsBooking(event);
  if (!manage && !own) return "";
  const remove = canDeleteBooking(event)
    ? `<button class="button danger-button" data-delete-event="${event.id}">Delete</button>`
    : canUnapproveBooking(event)
      ? `<button class="button danger-button" data-event-status="unapproved" data-id="${event.id}">Unapprove</button>`
      : "";
  const edit = canEditBooking(event)
    ? `<button class="button booking-edit" data-edit-booking="${event.id}">Edit</button>`
    : "";
  const approve =
    manage && ["pending", "unapproved"].includes(event.status)
      ? `<button class="button" data-event-status="approved" data-id="${event.id}">Approve</button>`
      : "";
  return `<div class="admin-actions booking-actions">${remove}${edit}${approve}</div>`;
}

function bookingForm(date = "", start = "", booking = null) {
  if (booking && !canEditBooking(booking)) return;
  if (!booking && !admin() && date && blockedRules(state.availability, date).length)
    return toast("This day is unavailable for bookings.");
  const renter = booking ? state.users.find((user) => user.id === booking.owner) : currentUser();
  let pricing = booking ? recordPricing(booking) : accountPricing(renter);
  if (booking) {
    date = booking.date;
    start = booking.start;
  }
  if (!booking && !hasPermission(currentUser(), "rentalBookings") && !admin())
    return toast("Booking creation is not enabled for your account.");
  if (!booking && admin() && !can("events"))
    return toast("Event creation is not enabled for your account.");
  if (
    !admin() &&
    (currentUser().status !== "active" ||
      (!booking && !hasPermission(currentUser(), "rentalBookings")))
  )
    return toast("Rental access must be enabled by an administrator.");
  const end = start
    ? `${String(Math.min(20, Number(start.slice(0, 2)) + 1)).padStart(2, "0")}:00`
    : "";
  // Existing bookings may retain their original date, even after that day passes.
  const today = dateKey(new Date());
  const earliestDate = booking && booking.date < today ? booking.date : today;
  const timeOptions = (selected, isEnd) =>
    `<option value="">Select time</option>${Array.from({ length: 12 }, (_, index) => {
      const value = `${String(9 + index).padStart(2, "0")}:00`;
      if ((!isEnd && index === 11) || (isEnd && index === 0)) return "";
      return `<option value="${value}" ${selected === value ? "selected" : ""}>${value}</option>`;
    }).join("")}`;
  openDialog(
    booking ? "Edit Event" : admin() ? "Create Event" : "New Booking Request",
    `<form id="booking-form" class="club-form portal-form"><label>Event name<input name="name" required maxlength="100"></label><label>Date<input type="date" name="date" value="${date}" min="${earliestDate}" required></label><div class="profile-fields"><label>Start time<select name="start" required>${timeOptions(start, false)}</select></label><label>End time<select name="end" required>${timeOptions(end, true)}</select></label></div>${admin() ? '<label>Booking type<select name="kind"><option value="club">Outdoor Club Event</option><option value="rental">Outdoor Field Rental</option></select></label>' : ""}<label>Additional notes<textarea name="notes" rows="3" placeholder="Optional"></textarea></label>${booking && admin() ? '<fieldset class="booking-pricing"><legend>Rental rates</legend><div class="booking-pricing-fields"></div><p class="muted">Override booking rates for this event</p></fieldset>' : ""}<div class="availability-warning" hidden><p class="muted"></p><label class="check" hidden><input type="checkbox" name="availabilityOverride">Override closure for this club event</label></div><div class="booking-estimate" aria-live="polite" hidden></div><p class="form-error" role="alert"></p>${booking ? `<div class="booking-save-actions">${canDeleteBooking(booking) ? `<button class="button danger-button booking-delete" type="button" data-delete-event="${booking.id}">Delete</button>` : ""}<button class="button" type="submit">Save</button>${admin() && booking.status !== "approved" ? '<button class="button" type="submit" name="decision" value="approve">Save and Approve</button>' : ""}</div>` : `<button class="button" type="submit">${admin() ? "Create Event" : "Submit Booking"}</button>`}</form>`
  );
  const form = dialogContent.querySelector("form");
  if (booking) {
    for (const key of ["name", "date", "start", "end", "notes", "kind"]) {
      if (form.elements[key]) form.elements[key].value = booking[key] || "";
    }
    const rateFields = form.querySelector(".booking-pricing-fields");
    if (rateFields) rateFields.innerHTML = pricingFields(pricing);
  }
  function updatePricing() {
    if (!booking || !can("bookingRates")) return;
    for (const key of [
      "hourlyRate",
      "initialHours",
      "initialRate",
      "additionalRate",
      "dailyRate"
    ]) {
      const input = form.elements[key];
      if (input && input.value !== "" && input.checkValidity()) pricing[key] = Number(input.value);
    }
  }
  function estimate() {
    updatePricing();
    const duration = hours({ start: form.elements.start.value, end: form.elements.end.value });
    const club = admin() && form.elements.kind.value === "club";
    const estimateBlock = form.querySelector(".booking-estimate");
    const rateFields = form.querySelector(".booking-pricing");
    if (rateFields) {
      rateFields.hidden = club;
      rateFields.disabled = club || !can("bookingRates");
    }
    const complete =
      form.elements.date.value && form.elements.start.value && form.elements.end.value;
    const validDuration =
      Number.isFinite(duration) && (admin() ? duration > 0 : duration >= 1 && duration <= 6);
    const closures = blockedRules(
      state.availability,
      form.elements.date.value,
      booking?.venueId || FIELD_VENUE
    );
    const unchanged = booking && occupied(booking) && form.elements.date.value === booking.date;
    const needsOverride = closures.length && !unchanged;
    const mayOverride = can("availability") && club;
    const warning = form.querySelector(".availability-warning");
    warning.hidden = !needsOverride;
    warning.querySelector("p").textContent = needsOverride
      ? `Unavailable: ${closures.map((rule) => rule.reason).join(" · ")}`
      : "";
    warning.querySelector("label").hidden = !mayOverride;
    const availabilityValid =
      !needsOverride || (mayOverride && form.elements.availabilityOverride.checked);
    const valid = Boolean(
      availabilityValid &&
        form.elements.name.value.trim() &&
        complete &&
        form.elements.date.value >= earliestDate &&
        validDuration &&
        form.checkValidity()
    );
    form.querySelectorAll('button[type="submit"]').forEach((button) => {
      button.disabled = !valid;
    });
    estimateBlock.hidden = club || !complete || !validDuration;
    estimateBlock.innerHTML = club
      ? "Outdoor Club Event · No rental charge"
      : bookingQuote(pricing, duration);
  }
  form.addEventListener("input", estimate);
  form.addEventListener("change", (event) => {
    if (booking && can("bookingRates") && event.target.name === "pricingType") {
      updatePricing();
      pricing.type = event.target.value;
      form.querySelector(".booking-pricing-fields").innerHTML = pricingFields(pricing);
      estimate();
    }
    estimate();
  });
  estimate();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    if (!booking && !admin() && !hasPermission(currentUser(), "rentalBookings")) return;
    if (booking && !canEditBooking(booking)) return;
    if (!booking && admin() && !can("events")) return;
    const duration = hours(data);
    const closures = blockedRules(state.availability, data.date, booking?.venueId || FIELD_VENUE);
    const unchanged = booking && occupied(booking) && data.date === booking.date;
    if (
      closures.length &&
      !unchanged &&
      !(can("availability") && data.kind === "club" && data.availabilityOverride)
    ) {
      form.querySelector(".form-error").textContent = "This day is unavailable for bookings.";
      return;
    }
    let error = "";
    if (data.date < earliestDate) error = "Choose a date on or after the earliest available date.";
    else if (!data.name.trim() || !form.checkValidity()) error = "Complete the required fields.";
    else if (
      !Number.isFinite(duration) ||
      minutes(data.start) % 60 ||
      minutes(data.end) % 60 ||
      minutes(data.start) < 540 ||
      minutes(data.end) > 1200 ||
      (admin() ? duration <= 0 : duration < 1 || duration > 6)
    )
      error = admin()
        ? "Choose an end time after the start time, between 9 AM and 8 PM."
        : "Choose a 1–6 hour booking between 9 AM and 8 PM.";
    else if (
      state.events.some(
        (existing) =>
          existing.id !== booking?.id &&
          occupied(existing) &&
          existing.date === data.date &&
          data.start < existing.end &&
          data.end > existing.start
      )
    )
      error = "This slot is already reserved by a pending or approved booking.";
    if (error) {
      form.querySelector(".form-error").textContent = error;
      return;
    }
    const kind = admin() ? data.kind : "rental";
    if (kind === "club" && can("availability") && data.availabilityOverride) {
      unblockDate(state.availability, data.date, booking?.venueId || FIELD_VENUE);
    }
    const values = {
      name: data.name,
      date: data.date,
      start: data.start,
      end: data.end,
      notes: data.notes,
      kind,
      venueId: booking?.venueId ?? "kru-outdoor-track",
      availabilityOverride: Boolean(
        can("availability") && data.kind === "club" && data.availabilityOverride
      ),
      ...(kind === "rental"
        ? {
            rate: pricing.hourlyRate,
            pricing: { ...pricing },
            feeExempt: rentalQuote(duration, pricing).total === 0
          }
        : {})
    };
    if (booking) {
      // Save preserves the renter; approval is an explicit separate submit action.
      Object.assign(booking, values);
      if (!admin()) booking.status = "pending";
      else if (event.submitter?.value === "approve") booking.status = "approved";
      if (kind !== "rental") {
        delete booking.pricing;
        delete booking.rate;
        delete booking.feeExempt;
      }
    } else {
      state.events.push({
        ...values,
        id: crypto.randomUUID(),
        owner: currentUser().id,
        status: admin() ? "approved" : "pending"
      });
    }
    dialog.close();
    render();
    if (booking) showEvent(booking.id);
    else if (!admin())
      openDialog(
        "Booking submitted",
        "<p>Your booking request has been submitted. An admin will review it soon.</p>"
      );
    toast(booking ? "Booking updated." : admin() ? "Event created." : "Booking submitted.");
  });
}

function venuePhoto(event) {
  // Existing club/rental records all use the outdoor field until other venues are added.
  const venue = event.venueId ?? "kru-outdoor-track";
  return venue === "kru-outdoor-track"
    ? '<div class="event-venue-hero"><img class="event-venue-photo" src="img/venue-kru-outdoor-track.jpg" alt="KwadsRUs outdoor club field in Pitt Meadows"></div>'
    : "";
}

function positionVenuePhoto() {
  const photo = dialogContent.querySelector(".event-venue-hero");
  if (!photo) return;
  dialog.classList.add("event-photo-dialog");
  dialogContent.prepend(photo);
}

function showEvent(id) {
  const event = state.events.find((entry) => entry.id === id);
  if (!event) return;
  if (limitedEventDetails(event)) {
    openDialog(
      "Pending booking",
      `${eventSchedule(event)}${venuePhoto(event)}<p class="muted">This time slot is reserved while awaiting approval.</p>`
    );
    positionVenuePhoto();
    return;
  }
  const user = state.users.find((entry) => entry.id === event.owner);
  const financial = admin() || currentUser().id === event.owner;
  const renterName = user
    ? [fullName(user), user.companyName || user.legalCompanyName].filter(Boolean).join(" · ")
    : "Deleted user";
  const profileUrl = new URL("profile.html", location.href);
  profileUrl.searchParams.set("dev", "true");
  profileUrl.searchParams.set("user", event.owner);
  profileUrl.searchParams.set(
    "from",
    document.body.dataset.view === "index" ? "index" : "calendar"
  );
  openDialog(
    event.name,
    `${event.owner !== currentUser().id ? `<p class="booking-renter">Submitted by ${user && can("viewProfiles") ? `<a class="text-action inline-action" href="${escape(profileUrl.href)}">${escape(renterName)}</a>` : escape(renterName)}</p>` : ""}
    ${eventSchedule(event)}
    ${venuePhoto(event)}
    ${event.notes ? `<p>${escape(event.notes)}</p>` : ""}
    ${financial && event.kind === "rental" ? `<div class="booking-estimate">${bookingQuote(recordPricing(event), hours(event))}</div>` : ""}
    ${bookingActions(event)}`,

    "booking-details"
  );
  const title = dialogContent.querySelector("#dialog-title");
  const header = document.createElement("div");
  header.className = "booking-details-header";
  const typeLabel = document.createElement("div");
  typeLabel.className = "booking-type-label";
  typeLabel.textContent = event.kind === "club" ? "Outdoor Club Event" : "Outdoor Field Rental";
  title.before(typeLabel, header);
  header.append(title);
  header.insertAdjacentHTML("beforeend", badge(event.status));
  positionVenuePhoto();
}

function certificationDialog(userId) {
  const user = state.users.find((entry) => entry.id === userId);
  const own = user?.id === currentUser().id;
  if (!user || !hasPermission(user, "rpasRequired") || (!own && !can("viewProfiles"))) return;
  const editable = own && admin();
  const uploadAllowed = own;
  let draft = { ...(user.rpas || {}) };
  const certificate = draft;
  openDialog(
    "Transport Canada RPAS Certification",
    `
    <div class="rpas-instructions">
    <p>To retrieve your up-to-date RPAS certificate, <a class="text-action inline-action" href="https://secweb.tc.canada.ca/" target="_blank" rel="noopener noreferrer">visit the RPAS portal</a>.</p>
    <p>If you don’t yet have a TC RPAS certification, study and take the online exam. More info on <a class="text-action inline-action" href="https://tc.canada.ca/en/aviation/drone-safety" target="_blank" rel="noopener noreferrer">Transport Canada’s Drone Safety website</a>.</p>
    </div>
    <form class="club-form portal-form" id="rpas-form">
      ${uploadAllowed ? '<div class="certificate-upload"><label>Upload your latest certificate<input type="file" name="certificate" aria-describedby="certificate-upload-help" accept="application/pdf,image/jpeg,image/png,image/webp"></label><p class="muted" id="certificate-upload-help">PDF, JPG, PNG or WebP · Up to 10 MB. Certificate details are filled automatically.</p></div>' : ""}
      <p class="muted" role="status" id="rpas-status"></p>
      <div class="profile-fields">${[
        ["type", "RPA certificate type", "text"],
        ["issueDate", "Issue date", "date"],
        ["accountNumber", "TC account number", "text"],
        ["certificateNumber", "Certificate number", "text"]
      ]
        .map(
          ([name, label, type]) =>
            `<label>${label}<input name="${name}" type="${type}" value="${escape(certificate[name] || "")}" ${name !== "certificateNumber" ? "required" : ""} ${editable ? "" : "readonly"}></label>`
        )
        .join("")}</div>
      ${uploadAllowed ? '<button class="button" type="submit" disabled>Save</button>' : ""}
    </form>`
  );
  const form = dialogContent.querySelector("#rpas-form");
  const status = form.querySelector("#rpas-status");
  let dismissed = false;
  dialog.addEventListener(
    "close",
    () => {
      dismissed = true;
    },
    { once: true }
  );
  const saveButton = form.querySelector('[type="submit"]');
  let reading = false;
  const updateSaveButton = () => {
    if (saveButton)
      saveButton.disabled =
        reading ||
        !["type", "issueDate", "accountNumber"].every((name) => form.elements[name].value.trim()) ||
        !form.checkValidity();
  };
  updateSaveButton();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!uploadAllowed || reading || saveButton.disabled || !form.reportValidity()) return;
    user.rpas = { ...draft };
    if (dev) savePortal(state, role);
    dialog.close();
    render();
  });
  form.addEventListener("input", (event) => {
    if (!editable || event.target.type === "file") return;
    draft[event.target.name] = event.target.value;
    updateSaveButton();
  });
  form.elements.certificate?.addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    input.disabled = true;
    reading = true;
    updateSaveButton();
    status.textContent = "Reading certificate…";
    try {
      const extracted = await readCertificate(file);
      if (dismissed || !form.isConnected) return;
      draft = { ...extracted, fileName: file.name };
      for (const [name, value] of Object.entries(extracted)) {
        if (form.elements[name]) form.elements[name].value = value;
      }
      form.querySelector(".certificate-upload").hidden = true;
      status.textContent = "Certificate details extracted. The file was not stored in the server.";
    } catch (error) {
      if (!dismissed && form.isConnected)
        status.textContent =
          error.message || "Unable to read this certificate. Please try another copy.";
    } finally {
      reading = false;
      input.disabled = false;
      input.value = "";
      updateSaveButton();
    }
  });
}

function connectDialog() {
  if (!hasPermission(currentUser(), "multigpRequired")) return;
  openDialog(
    "Connect with MultiGP",
    `<form class="club-form portal-form" id="connect-form"><label>Email<input type="email" name="email" autocomplete="username" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><p class="muted">Your MultiGP credentials are used only to sign in and are never stored.</p><button class="button" type="submit">Connect</button></form>`,
    "multigp-connect"
  );
  const form = dialogContent.querySelector("form");
  dialog.addEventListener("close", () => form.reset(), { once: true });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // UI preview only. Never copy credentials into the persisted preview state.
    currentUser().multigp ||= "Demo MultiGP account";
    form.reset();
    dialog.close();
    render();
    toast("Demo MultiGP connection updated.");
  });
}
function waiverDialog() {
  if (!hasPermission(currentUser(), "waiverRequired")) return;
  openDialog(
    "Liability waiver",
    `<p>${currentUser().waiver ? "Signed · Demo record" : "Not signed"}</p><div class="waiver-preview"><h3>Club field liability waiver</h3><p>The club’s final waiver document will appear here. This preview does not contain legal waiver terms and does not record a signature.</p></div>${!currentUser().waiver ? '<button class="button" data-action="demo-waiver">Simulate signed waiver</button>' : ""}`
  );
}
function newGuestDialog() {
  if (!can("guests")) return;
  openDialog(
    "New Guest",
    `
      <form class="club-form portal-form" id="create-user-form">
      <div class="profile-fields">
        <label>First name<input name="firstName" autocomplete="off" required></label>
        <label>Last name<input name="lastName" autocomplete="off" required></label>
        <label>Phone number<input name="phone" type="tel" autocomplete="off" required></label>
        <label>Email<input name="email" type="email" autocomplete="off" required></label>
        <label class="guest-password-field">Password<input name="temporaryPassword" type="password" autocomplete="new-password" required></label>
        <label>Company Name (Legal)<input name="legalCompanyName" autocomplete="off" placeholder="Optional"></label>
        <label>DBA<input name="companyName" autocomplete="off" placeholder="Optional"></label>
        <label data-company-role hidden>Role<input name="companyRole" placeholder="Optional"></label>
      </div>
      <button class="button" type="submit">Submit</button>
    </form>`
  );
  const guestForm = dialogContent.querySelector("#create-user-form");
  dialog.addEventListener("close", () => guestForm.reset(), { once: true });
  guestForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!can("guests")) return;
    const data = Object.fromEntries(new FormData(guestForm));
    // Authentication is not connected. Never retain the demo password in state or storage.
    delete data.temporaryPassword;
    if (state.users.some((user) => user.email.toLowerCase() === data.email.toLowerCase()))
      return toast("A user with this email already exists.");
    const userId = crypto.randomUUID();
    state.users.push({
      ...data,
      id: userId,
      rate: 65,
      rentalPricing: null,
      city: "",
      occupation: "",
      pilot: "",
      multigp: "",
      avatar: "",
      joined: dateKey(new Date()),
      type: "guest",
      role: "guest",
      status: "active",
      waiver: false,
      permissions: { rentalBookings: false },
      notes: ""
    });
    guestForm.reset();
    dialog.close();
    openUserProfile(userId, "personal-info");
  });
}

function render() {
  const profileLink = document.querySelector('#portal-nav [data-page="profile"]');
  const membersLink = document.querySelector('#portal-nav [data-page="members"]');
  membersLink.after(profileLink);
  document.querySelectorAll("[data-admin]").forEach((element) => {
    element.hidden = !admin();
  });
  membersLink.hidden = !currentUser() || !hasPermission(currentUser(), "directory");
  let view = document.body.dataset.view || "index";
  if (dev) savePortal(state, role);
  if (!["index", "calendar", "profile", "members"].includes(view)) view = "index";
  document.querySelectorAll("#portal-nav .nav-link").forEach((link) => {
    link.classList.toggle("active", link.dataset.page === view);
    if (link.dataset.page === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (!dev) {
    content.innerHTML =
      heading("Members Area") +
      '<article class="portal-card"><p>Please sign in from the club website. This prototype is available in development mode.</p><a class="text-action" href="../?feat=[members]">Return to login</a></article>';
    document.querySelector(".preview-bar").hidden = true;
    return;
  }
  if (view === "members" && (!currentUser() || !hasPermission(currentUser(), "directory"))) {
    content.innerHTML =
      heading("Members") + empty("Directory access is not enabled for your account.");
    return;
  }
  if (!currentUser()) {
    content.innerHTML =
      heading("Account unavailable") +
      empty("This sample account was deleted. Choose another role or reset the preview.");
    return;
  }
  if (view === "profile" && new URLSearchParams(location.search).get("new") === "guest") {
    if (can("guests")) {
      profile();
      newGuestDialog();
    } else content.innerHTML = empty("Only admins can create guest accounts.");
    return;
  }
  ({ index: dashboard, calendar, profile, members })[view]();
}

function handleClick(event) {
  const button = event.target.closest("button");
  if (!button) {
    const row = event.target.closest("[data-member-row]");
    if (row && (can("viewProfiles") || row.dataset.memberRow === currentUser().id))
      return openUserProfile(row.dataset.memberRow);
    const day = event.target.closest(".month-day");
    const date = day?.querySelector("[data-date]")?.dataset.date;
    if (date) bookingForm(date);
    return;
  }
  if (button.hasAttribute("data-calendar-settings") && can("availability")) {
    calendarSettings();
    return;
  }
  if (button.dataset.editAvailability && can("availability")) {
    calendarSettings(button.dataset.editAvailability);
    return;
  }
  if (button.dataset.deleteAvailability && can("availability")) {
    const id = button.dataset.deleteAvailability;
    const rule = state.availability.find((entry) => entry.id === id);
    if (!rule) return;
    openDialog(
      "Delete availability rule?",
      `<p>${escape(rule.reason)}</p><p>These dates will become bookable unless another rule blocks them. Existing bookings will be kept.</p><div class="delete-account-actions"><button class="button danger-button" data-confirm-availability="${id}">Yes, Delete</button></div>`,
      "delete-account"
    );
    return;
  }
  if (button.dataset.confirmAvailability && can("availability")) {
    state.availability = state.availability.filter(
      (entry) => entry.id !== button.dataset.confirmAvailability
    );
    savePortal(state, role);
    render();
    calendarSettings();
    return;
  }
  if (button.dataset.editBooking) {
    const booking = state.events.find((entry) => entry.id === button.dataset.editBooking);
    if (canEditBooking(booking)) bookingForm("", "", booking);
    return;
  }
  if (button.hasAttribute("data-upload-avatar")) {
    content.querySelector("#profile-photo")?.click();
    return;
  }
  if (button.dataset.profileTab) {
    const user = state.users.find((entry) => entry.id === button.dataset.user);
    if (!user || (!can("viewProfiles") && user.id !== currentUser().id)) return;
    profileTabs.set(user.id, button.dataset.profileTab);
    const url = new URL(location.href);
    url.searchParams.set("tab", button.dataset.profileTab.toLowerCase().replaceAll(" ", "-"));
    history.replaceState(null, "", url);
    profile(user);
    content.querySelector('[role="tab"][aria-selected="true"]').focus();
    return;
  }
  if (button.dataset.event) return showEvent(button.dataset.event);
  if (button.dataset.member && (can("viewProfiles") || button.dataset.member === currentUser().id))
    return openUserProfile(button.dataset.member);
  if (button.dataset.calendar) {
    calendarDate = new Date(
      calendarDate.getFullYear(),
      calendarDate.getMonth() + (button.dataset.calendar === "next" ? 1 : -1),
      1
    );
    calendar();
    return;
  }
  if (button.dataset.date) return bookingForm(button.dataset.date, button.dataset.start || "10:00");
  if (button.dataset.filter) {
    memberFilter = button.dataset.filter;
    members();
    return;
  }
  if (button.dataset.eventStatus) {
    const entry = state.events.find((item) => item.id === button.dataset.id);
    if (!entry) return;
    const next = button.dataset.eventStatus;
    if (next === "unapproved") {
      if (!canUnapproveBooking(entry)) return;
    } else if (next === "approved") {
      if (
        entry.status === "unapproved" &&
        blockedRules(state.availability, entry.date, entry.venueId || FIELD_VENUE).length &&
        !entry.availabilityOverride
      ) {
        return toast(
          "This day is unavailable. Edit the booking to choose another date or override it for a club event."
        );
      }
      if (!can("bookings") || !["pending", "unapproved"].includes(entry.status)) return;
      if (
        state.events.some(
          (other) =>
            other.id !== entry.id &&
            occupied(other) &&
            other.date === entry.date &&
            entry.start < other.end &&
            entry.end > other.start
        )
      ) {
        return toast("This time slot is already reserved by another booking.");
      }
    } else return;
    entry.status = next;
    dialog.close();
    render();
    showEvent(entry.id);
    toast(
      next === "approved" ? "Booking approved." : "Booking unapproved. The slot is available again."
    );
    return;
  }
  if (button.dataset.deleteEvent) {
    const id = button.dataset.deleteEvent;
    if (!canDeleteBooking(state.events.find((entry) => entry.id === id))) return;
    openDialog(
      "Delete event?",
      '<p>The booking will be removed and its time slot released.</p><button class="danger-button" data-confirm-event="' +
        id +
        '">Delete this event</button>'
    );
    return;
  }
  if (button.dataset.confirmEvent) {
    if (!canDeleteBooking(state.events.find((entry) => entry.id === button.dataset.confirmEvent)))
      return;
    state.events = state.events.filter((entry) => entry.id !== button.dataset.confirmEvent);
    dialog.close();
    render();
    toast("Event deleted.");
    return;
  }
  if (button.dataset.membership && can("applications")) {
    const user = state.users.find((entry) => entry.id === button.dataset.user);
    if (!user || user.status !== "pending") return;
    if (button.dataset.membership === "reject") {
      openDialog(
        `Reject ${user.firstName || fullName(user)}'s application?`,
        `<p>This will mark the application as rejected and deactivate the account. Their information will be kept.</p><div class="delete-account-actions"><button class="button danger-button" data-confirm-rejection="${user.id}">Yes, Reject</button></div>`,
        "delete-account"
      );
      return;
    }
    if (button.dataset.membership !== "accept") return;
    user.applicationRejected = false;
    user.status = "active";
    user.approvedAt = dateKey(new Date());
    // Approval grants platform access, not a paid membership term.
    user.membershipPaid = false;
    user.joined = "";
    user.expires = "";
    user.membershipRenewedAt = "";
    dialog.close();
    render();
    toast("Application accepted. Account access enabled.");
    return;
  }
  if (button.dataset.confirmRejection && can("applications")) {
    const user = state.users.find((entry) => entry.id === button.dataset.confirmRejection);
    if (!user || user.status !== "pending" || user.isOwner) return;
    user.applicationRejected = true;
    user.status = "inactive";
    dialog.close();
    render();
    toast("Application rejected.");
    return;
  }
  if (button.dataset.changeRole && can("roles")) {
    const user = state.users.find((entry) => entry.id === button.dataset.changeRole);
    if (!user || user.isOwner || user.status === "pending" || user.applicationRejected) return;
    openDialog(
      `Change ${user.firstName || fullName(user)}'s role`,
      `<form class="club-form portal-form" id="role-form"><label>User type<select name="role">${["guest", "member", "admin"].map((value) => `<option value="${value}" ${user.role === value ? "selected" : ""}>${value[0].toUpperCase() + value.slice(1)}</option>`).join("")}</select></label><p class="muted">Admins have member features and can manage users and bookings.</p><button class="button" type="submit">Save</button></form>`
    );
    dialogContent.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (!can("roles") || user.isOwner) return;
      const nextRole = new FormData(event.target).get("role");
      if (!["guest", "member", "admin"].includes(nextRole)) return;
      user.role = nextRole;
      user.type = nextRole === "guest" ? "guest" : "member";
      dialog.close();
      render();
    });
    return;
  }
  if (button.dataset.promoteUser && can("roles")) {
    const user = state.users.find((entry) => entry.id === button.dataset.promoteUser);
    if (!user || user.isOwner || !["guest", "member"].includes(user.role)) return;
    const nextRole = user.role === "guest" ? "member" : "admin";
    openDialog(
      `Promote ${user.firstName || fullName(user)} to ${nextRole === "member" ? "Member" : "Admin"}?`,
      `<p>${nextRole === "admin" ? "They will retain member features and gain user and booking management access." : "They will gain membership features, including MultiGP linking, waivers, and renewal."}</p><div class="delete-account-actions"><button class="secondary-button" data-confirm-promote="${user.id}">Yes, Promote</button></div>`,
      "delete-account"
    );
    return;
  }
  if (button.dataset.confirmPromote && can("roles")) {
    const user = state.users.find((entry) => entry.id === button.dataset.confirmPromote);
    if (!user || user.isOwner || !["guest", "member"].includes(user.role)) return;
    user.role = user.role === "guest" ? "member" : "admin";
    user.type = "member";
    user.pilot ??= "";
    user.dob ??= "";
    dialog.close();
    render();
    return;
  }
  if (button.dataset.toggleUser && can("activation")) {
    const user = state.users.find((entry) => entry.id === button.dataset.toggleUser);
    if (!user || user.isOwner || user.id === currentUser().id) return;
    if (user.status === "active") {
      openDialog(
        `Deactivate ${user.firstName || fullName(user)}'s account?`,
        `<p>This user will no longer be able to request bookings. Their information and existing bookings will be kept.</p><div class="delete-account-actions"><button class="danger-button" data-confirm-deactivate="${user.id}">Yes, Deactivate</button></div>`,
        "delete-account"
      );
      return;
    }
    user.status = "active";
    user.applicationRejected = false;
    render();
    return;
  }
  if (button.dataset.confirmDeactivate && can("activation")) {
    const user = state.users.find((entry) => entry.id === button.dataset.confirmDeactivate);
    if (!user || user.isOwner || user.id === currentUser().id) return;
    user.status = "inactive";
    dialog.close();
    render();
    return;
  }
  if (button.dataset.deleteUser && can("deleteUsers")) {
    const id = button.dataset.deleteUser;
    if (id === currentUser().id) return;
    const user = state.users.find((entry) => entry.id === id);
    if (!user || user.isOwner || user.status !== "inactive") return;
    openDialog(
      `Delete ${user.firstName || fullName(user)}'s account?`,
      `<p>This removes the sample user and their sample bookings.</p><div class="delete-account-actions"><button class="danger-button" data-confirm-user="${id}">Yes, Delete</button></div>`,
      "delete-account"
    );
    return;
  }
  if (button.dataset.confirmUser && can("deleteUsers")) {
    const id = button.dataset.confirmUser;
    if (id === currentUser().id) return;
    const user = state.users.find((entry) => entry.id === id);
    if (!user || user.isOwner || user.status !== "inactive") return;
    state.users = state.users.filter((entry) => entry.id !== id);
    state.events = state.events.filter((entry) => entry.owner !== id);
    dialog.close();
    if (document.body.dataset.view === "profile") {
      if (dev) savePortal(state, role);
      window.location.assign("members.html?dev=true");
      return;
    }
    render();
    toast("Demo user deleted.");
    return;
  }
  const action = button.dataset.action;
  if (action === "sign-out") {
    dialog.close();
    window.location.assign("../?feat=[members]");
    return;
  }
  if (action === "change-password") {
    openDialog(
      "Change Password",
      "<p>Password changes will be available once member authentication is connected.</p>"
    );
  }
  if (action === "new-booking") bookingForm();
  if (action === "connect") connectDialog();
  if (action === "waiver") waiverDialog();
  if (action === "demo-waiver") {
    currentUser().waiver = true;
    currentUser().waiverSignedAt = dateKey(new Date());
    if (dev) savePortal(state, role);
    dialog.close();
    render();
    toast("Demo waiver marked signed.");
  }
  if (action === "renew")
    openDialog(
      "Renew membership",
      '<p>Your renewal checkout will appear here once membership pricing and payments are connected.</p><p class="muted">No payment will be taken in this preview.</p>'
    );
  if (action === "create-user" && can("guests")) {
    newGuestDialog();
  }
}
content.addEventListener("change", (event) => {
  const input = event.target;
  if (!input.matches("[data-permission]") || !currentUser().isOwner) return;
  const user = state.users.find((entry) => entry.id === input.dataset.user);
  const keys = [
    "directory",
    "viewProfiles",
    "editProfiles",
    "guests",
    "applications",
    "activation",
    "rates",
    "events",
    "availability",
    "bookings",
    "bookingRates",
    "roles",
    "deleteUsers",
    "membershipFeeWaived",
    "waiverRequired",
    "rpasRequired",
    "multigpRequired",
    "rentalBookings",
    "becomeMember"
  ];
  if (!user || !keys.includes(input.dataset.permission)) return;
  user.permissions ||= {};
  user.permissions[input.dataset.permission] = input.checked;
  if (dev) savePortal(state, role);
  // Rebuild dependent tabs and sections immediately, preserving the selected tab.
  profile(user);
});
document.addEventListener("input", (event) => {
  if (!["companyName", "legalCompanyName"].includes(event.target.name)) return;
  const form = event.target.closest("form");
  const roleField = form?.querySelector("[data-company-role]");
  if (roleField) {
    roleField.hidden = ![form.elements.companyName, form.elements.legalCompanyName].some((input) =>
      input?.value.trim()
    );
  }
});
document.addEventListener("click", (event) => {
  const invoice = event.target.closest("[data-membership-invoice]");
  if (invoice) {
    const user = state.users.find((entry) => entry.id === invoice.dataset.membershipInvoice);
    if (user && (user.id === currentUser().id || can("viewProfiles"))) {
      openDialog("Membership invoice", "<p>No membership invoice is available yet.</p>");
    }
  }
  const button = event.target.closest("[data-rpas-user]");
  if (button) certificationDialog(button.dataset.rpasUser);
});
content.addEventListener("click", (event) => {
  const button = event.target.closest("[data-directory-sort]");
  if (!button) return;
  const key = button.dataset.directorySort;
  if (!["name", "rpas", "waiver", "membership", "lastLogin", "access"].includes(key)) return;
  if (key !== "name" && !admin()) return;
  memberSort = {
    key,
    direction:
      memberSort.key === key && memberSort.direction === "ascending" ? "descending" : "ascending"
  };
  members();
  content.querySelector(`[data-directory-sort="${key}"]`)?.focus({ preventScroll: true });
});
content.addEventListener("click", handleClick);
dialogContent.addEventListener("click", handleClick);
// Only prototype state is updated here. A backend save can use this same edit boundary.
function updateProfileField(event) {
  const input = event.target;
  const form = input.closest("[data-profile], [data-rental]");
  if (!form || !input.name) return;
  const user = state.users.find(
    (entry) => entry.id === (form.dataset.profile || form.dataset.rental)
  );
  if (!user) return;
  const canEditMultigpId =
    input.name === "multigpId" && admin() && (!user.isOwner || currentUser().isOwner);
  if (form.dataset.profile && !canEditProfile(user) && !canEditMultigpId) return;

  if (form.dataset.profile) {
    if (input.name === "multigpId" && !canEditMultigpId) return;
    if (user.role === "guest" && ["pilot", "multigpId"].includes(input.name)) return;
    if (!input.checkValidity() || (input.required && !input.value.trim())) return;
    user[input.name] = input.value;
    const scope = form.closest(".profile-tab-panel").parentElement;
    scope.querySelector(".profile-intro h2").textContent = fullName(user);
    scope.querySelector(".profile-intro p").textContent = userType(user);
  } else {
    if (
      !hasPermission(user, "rentalBookings") ||
      !can("rates") ||
      (user.isOwner && !currentUser().isOwner)
    )
      return;
    if (input.name === "pricingType") {
      if (input.disabled) return;
      user.rentalPricing = { ...accountPricing(user), type: input.value };
      render();
    } else if (
      ["hourlyRate", "initialHours", "initialRate", "additionalRate", "dailyRate"].includes(
        input.name
      )
    ) {
      if (input.disabled || !input.checkValidity() || input.value === "") return;
      user.rentalPricing = { ...accountPricing(user), [input.name]: Number(input.value) };
      user.rate = user.rentalPricing.hourlyRate;
    }
  }
  if (dev) savePortal(state, role);
}
document.addEventListener("input", updateProfileField);
document.addEventListener("change", updateProfileField);
document.addEventListener("submit", (event) => {
  if (event.target.matches("[data-profile], [data-rental]")) event.preventDefault();
});

function preserveSearch(input, redraw) {
  const position = input.selectionStart;
  redraw();
  const replacement = document.getElementById(input.id);
  replacement.focus();
  replacement.setSelectionRange(position, position);
}
content.addEventListener("input", (event) => {
  if (event.target.id === "calendar-search") {
    calendarSearch = event.target.value;
    preserveSearch(event.target, calendar);
  }
  if (event.target.id === "member-search") {
    memberSearch = event.target.value;
    preserveSearch(event.target, members);
  }
});
roleSelect.addEventListener("change", () => {
  role = roleSelect.value;
  dialog.close();
  render();
});
document.querySelector(".members-close").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) {
    const r = dialog.getBoundingClientRect();
    if (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    )
      dialog.close();
  }
});
const menu = document.querySelector(".menu-button");
const nav = document.querySelector("#portal-nav");
menu.addEventListener("click", () => {
  nav.classList.add("menu-transition");
  const open = menu.getAttribute("aria-expanded") !== "true";
  menu.setAttribute("aria-expanded", String(open));
  nav.classList.toggle("open", open);
});
nav.addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    nav.classList.remove("open");
    menu.setAttribute("aria-expanded", "false");
  }
});
window.addEventListener("pagehide", () => {
  if (dev && !resetting) savePortal(state, role);
});
window.addEventListener("pageshow", async (event) => {
  // Browser Back can restore an old page from memory rather than reload it.
  if (event.persisted && dev) {
    const restored = await getPortal();
    Object.assign(state, restored.state);
    role = restored.role;
    roleSelect.value = role;
    render();
  }
});
window.matchMedia("(max-width:760px)").addEventListener("change", () => {
  nav.classList.remove("open", "menu-transition");
  menu.setAttribute("aria-expanded", "false");
});
render();

// Real page links keep browser Back/Forward and independently loadable sections.
document.querySelectorAll("[data-page]").forEach((link) => {
  const url = new URL(link.href);
  if (dev) url.searchParams.set("dev", "true");
  link.href = url;
});

// Standard keyboard navigation for the profile tab list.
document.addEventListener("keydown", (event) => {
  const tab = event.target.closest('[role="tab"][data-profile-tab]');
  if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
  let index = tabs.indexOf(tab);
  if (event.key === "Home") index = 0;
  else if (event.key === "End") index = tabs.length - 1;
  else index = (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  tabs[index].click();
});

content.addEventListener("change", async (event) => {
  const input = event.target;
  if (!input.matches("[data-avatar-user]")) return;
  const user = state.users.find((entry) => entry.id === input.dataset.avatarUser);
  if (!user || !canEditProfile(user)) return;
  const file = input.files[0];
  if (!file) return;
  const request = ++avatarUpload;
  try {
    const image = await prepareAvatar(file);
    if (request !== avatarUpload || !state.users.includes(user)) return;
    if (!canEditProfile(user)) return;
    user.avatar = image;
    render();
  } catch (error) {
    if (request === avatarUpload) toast(error.message || "This image could not be opened.");
    input.value = "";
  }
});

document.querySelector("#reset-preview").addEventListener("click", () => {
  resetting = true;
  avatarUpload++;
  resetPortal(role);
  const url = new URL(location.href);
  for (const key of ["user", "from", "tab", "new"]) url.searchParams.delete(key);
  if (url.href === location.href) location.reload();
  else location.replace(url);
});
