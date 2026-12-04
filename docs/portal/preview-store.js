// Session-only mock state lets separate pages share a preview without a backend.
const storageKey = "kru-members-preview-v3";
const roles = ["member", "guest", "owner", "admin"];

function normalizeGuests(state) {
  const guest = state.users.find((user) => user.id === "u5" && user.role === "guest");
  if (guest && !guest.guestCompanySample) {
    Object.assign(guest, {
      firstName: "Adam",
      lastName: "Ledoux",
      email: "adaml@candrone.com",
      phone: "778-401-3550",
      city: "Burnaby",
      occupation: "UAV Certified Training Specialist",
      legalCompanyName: "Dronelogics Systems Inc",
      companyName: "CanDrone",
      guestCompanySample: true
    });
  }
  for (const user of state.users) {
    if (user.role === "guest") delete user.dob;
  }
}

function normalizeAccounts(state, seed) {
  if (!state.explicitPaymentRecordsVersion) {
    for (const user of state.users) {
      const sample = seed.users.find((entry) => entry.id === user.id);
      if (user.membershipPaid === undefined && sample?.membershipPaid !== undefined) {
        user.membershipPaid = sample.membershipPaid;
      }
    }
    state.explicitPaymentRecordsVersion = 1;
  }

  if (!state.overviewDatesVersion) {
    for (const user of state.users) {
      const sample = seed.users.find((entry) => entry.id === user.id);
      if (!sample) continue;
      if (user.waiver && !user.waiverSignedAt) user.waiverSignedAt = sample.waiverSignedAt;
      if (user.type === "member" && user.status !== "pending" && !user.membershipRenewedAt) {
        user.membershipRenewedAt = sample.membershipRenewedAt;
      }
    }
    state.overviewDatesVersion = 1;
  }

  state.availability ||= structuredClone(seed.availability || []);
  delete state.invoices;
  if (!state.sampleAdminVersion) {
    const user = state.users.find((entry) => entry.id === "u7");
    const sample = seed.users.find((entry) => entry.id === "u7");
    if (user && sample) {
      for (const key of ["firstName", "lastName", "pilot", "role", "type", "email", "multigp"])
        user[key] = sample[key];
    }
    state.sampleAdminVersion = 1;
  }
  // Refresh sample login dates once; subsequent logins retain their real preview time.
  if (!state.sampleLoginDatesVersion) {
    for (const user of state.users) {
      const sample = seed.users.find((entry) => entry.id === user.id);
      if (sample) user.lastLoginAt = sample.lastLoginAt ?? null;
    }
    state.sampleLoginDatesVersion = 1;
  }
  // Refresh the named sample roster once without resetting other preview edits.
  if (!state.sampleMembersVersion) {
    for (const id of ["u1", "u3", "u4", "u6"]) {
      const user = state.users.find((entry) => entry.id === id);
      const sample = seed.users.find((entry) => entry.id === id);
      if (user && sample) {
        for (const key of [
          "firstName",
          "lastName",
          "pilot",
          "status",
          "role",
          "type",
          "email",
          "multigp"
        ]) {
          user[key] = sample[key];
        }
      }
    }
    const adminSample = seed.users.find((entry) => entry.id === "u7");
    if (adminSample && !state.users.some((entry) => entry.id === "u7")) {
      state.users.push(structuredClone(adminSample));
    }
    state.sampleMembersVersion = 1;
  }
  // Migrate the previous singleton admin preview once, preserving later promotions.
  if (!state.accountModelVersion) {
    const sampleAdmin = state.users.find((user) => user.id === "u7");
    if (sampleAdmin) sampleAdmin.role = "admin";
    state.accountModelVersion = 1;
  }
  const owner = state.users.find((user) => user.isOwner || user.id === "u2");
  // Legacy mock blocks predate creator metadata; attribute those samples to the Owner.
  if (owner) {
    for (const rule of state.availability) {
      if (!rule.createdBy) {
        rule.createdBy = owner.id;
        rule.createdByIsOwner = true;
        rule.createdByCompany = owner.companyName || owner.legalCompanyName;
      }
    }
  }
  for (const user of state.users) {
    if (user.lastLoginAt === undefined)
      user.lastLoginAt = seed.users.find((entry) => entry.id === user.id)?.lastLoginAt ?? null;
    if (typeof user.avatar === "string" && user.avatar.startsWith("../images/")) {
      user.avatar = "../img/" + user.avatar.slice("../images/".length);
    }
    user.permissions ||= {};
    user.permissions.rentalBookings ??= user.rentalEnabled ?? true;
    delete user.rentalEnabled;
    if (user.permissions?.rentalFeeWaived === true) {
      user.rate = 0;
      user.rentalPricing = { type: "hourly", hourlyRate: 0 };
    }
    if (user.permissions) delete user.permissions.rentalFeeWaived;
    if (user.status === "pending") {
      user.joined = "";
      user.expires = "";
    }
    user.isOwner = user === owner;
    if (user.role === "admin") user.type = "member";
  }
  if (owner) {
    if (!owner.membershipDateUpdated) {
      owner.joined = "2019-04-13";
      owner.membershipDateUpdated = true;
    }
    const defaults = seed.users.find((user) => user.isOwner);
    for (const [key, value] of Object.entries(defaults)) {
      if (owner[key] === undefined) owner[key] = value;
    }
    Object.assign(owner, {
      role: "admin",
      type: "member",
      membershipPaid: true
    });
  }
}

export function loadPreview(seed) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (
      saved &&
      roles.includes(saved.role) &&
      Array.isArray(saved.state?.users) &&
      Array.isArray(saved.state?.events)
    ) {
      if (saved.version !== 2) {
        for (const event of seed.events.filter((entry) => ["e6", "e7", "e8"].includes(entry.id))) {
          if (!saved.state.events.some((entry) => entry.id === event.id))
            saved.state.events.push(event);
        }
      }
      normalizeAccounts(saved.state, seed);
      normalizeGuests(saved.state);
      return saved;
    }
  } catch {
    // The preview still works when browser storage is disabled.
  }
  return { role: "member", state: structuredClone(seed) };
}

export function savePreview(state, role, seed) {
  normalizeAccounts(state, seed);
  normalizeGuests(state);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ version: 2, state, role }));
  } catch {
    // In-memory interactions remain available for this page.
  }
}

export function resetPreview(role = "member", seed) {
  savePreview(structuredClone(seed), role, seed);
}
