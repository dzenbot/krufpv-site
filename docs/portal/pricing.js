// Accounts have editable pricing; bookings carry their own snapshots.
export function normalizePricing(value = {}) {
  return {
    type: ["hourly", "tiered", "daily"].includes(value.type) ? value.type : "hourly",
    hourlyRate: value.hourlyRate ?? 45,
    initialHours: value.initialHours ?? 2,
    initialRate: value.initialRate ?? 80,
    additionalRate: value.additionalRate ?? 50,
    dailyRate: value.dailyRate ?? 300
  };
}

export function accountPricing(user) {
  return normalizePricing(user.rentalPricing ?? { hourlyRate: user.rate });
}

export function recordPricing(record) {
  return normalizePricing(record.pricing ?? { hourlyRate: record.rate });
}

const dollars = (amount) =>
  new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD"
  }).format(amount);

export function describePricing(pricing) {
  const p = normalizePricing(pricing);
  if (p.type === "daily") return `${dollars(p.dailyRate)} CAD per booking day`;
  if (p.type === "tiered") {
    return `${dollars(p.initialRate)} CAD/hour for the first ${p.initialHours} hours, then ${dollars(p.additionalRate)} CAD/hour`;
  }
  return `${dollars(p.hourlyRate)} CAD/hour`;
}

export function rentalQuote(duration, pricing) {
  const p = normalizePricing(pricing);
  if (!Number.isFinite(duration) || duration <= 0) return { total: 0, lines: [] };
  let lines;
  if (p.type === "daily") {
    lines = [{ label: "Daily rate", quantity: 1, rate: p.dailyRate, amount: p.dailyRate }];
  } else if (p.type === "tiered") {
    const first = Math.min(duration, p.initialHours);
    const additional = Math.max(0, duration - p.initialHours);
    lines = [
      {
        label: `${first} hours × ${dollars(p.initialRate)} CAD`,
        quantity: first,
        rate: p.initialRate,
        amount: first * p.initialRate
      }
    ];
    if (additional)
      lines.push({
        label: `${additional} additional hours × ${dollars(p.additionalRate)} CAD`,
        quantity: additional,
        rate: p.additionalRate,
        amount: additional * p.additionalRate
      });
  } else {
    lines = [
      {
        label: `${duration} hours × ${dollars(p.hourlyRate)} CAD`,
        quantity: duration,
        rate: p.hourlyRate,
        amount: duration * p.hourlyRate
      }
    ];
  }
  return {
    lines,
    total: Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
  };
}
