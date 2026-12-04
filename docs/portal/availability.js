// Availability rules are date-based and scoped to a venue, never expanded forever.
export const FIELD_VENUE = "kru-outdoor-track";
export function ruleMatches(rule, date, venueId = FIELD_VENUE) {
  if ((rule.venueId || FIELD_VENUE) !== venueId || date < rule.startDate) return false;
  if (rule.endDate && date > rule.endDate) return false;
  if (rule.excludedDates?.includes(date)) return false;
  if (rule.type === "single") return date === rule.startDate;
  if (rule.type === "range") return true;
  return rule.type === "recurring" && rule.weekdays.includes(new Date(`${date}T12:00:00`).getDay());
}
export function blockedRules(rules, date, venueId = FIELD_VENUE) {
  return date ? rules.filter((rule) => ruleMatches(rule, date, venueId)) : [];
}
export function validateRule(rule) {
  if (!["single", "range", "recurring"].includes(rule.type)) return "Choose a rule type.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.startDate)) return "Choose a start date.";
  if (!rule.reason.trim()) return "Enter a reason for the closure.";
  if (rule.endDate && rule.endDate < rule.startDate)
    return "The end date must follow the start date.";
  if (rule.type === "range" && !rule.endDate) return "Choose an end date.";
  if (rule.type === "recurring" && !rule.weekdays.length) return "Select at least one weekday.";
  return "";
}
export function ruleConflicts(rule, events, today) {
  return events.filter(
    (event) =>
      ["pending", "approved"].includes(event.status) &&
      event.date >= today &&
      ruleMatches(rule, event.date, event.venueId || FIELD_VENUE)
  );
}

export function unblockDate(rules, date, venueId = FIELD_VENUE) {
  for (const rule of blockedRules(rules, date, venueId)) {
    rule.excludedDates = [...new Set([...(rule.excludedDates || []), date])];
  }
}
