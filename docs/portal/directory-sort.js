import { hasPermission } from "./permissions.js";
import { dateKey } from "./dates.js";

export function membershipPaid(user) {
  return (
    hasPermission(user, "membershipFeeWaived") ||
    (user.membershipPaid ??
      (["member", "admin"].includes(user.role) &&
        user.status === "active" &&
        user.expires >= dateKey(new Date())))
  );
}

function sortValue(user, key) {
  switch (key) {
    case "name":
      return (
        [user.firstName, user.lastName].filter(Boolean).join(" ") ||
        user.legalCompanyName ||
        user.companyName ||
        ""
      );
    case "rpas":
      return hasPermission(user, "rpasRequired")
        ? Number(Boolean(user.rpas?.type && user.rpas?.issueDate && user.rpas?.accountNumber))
        : null;
    case "waiver":
      return Number(Boolean(user.waiver));
    case "membership":
      return ["member", "admin"].includes(user.role) || hasPermission(user, "membershipFeeWaived")
        ? Number(membershipPaid(user))
        : null;
    case "lastLogin":
      return user.lastLoginAt ? Date.parse(user.lastLoginAt) || null : null;
    case "access":
      return user.status || "";
    default:
      return "";
  }
}

export function sortDirectory(users, key, direction = "ascending") {
  return [...users].sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    // Missing values and N/A stay at the bottom in either direction.
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    const result =
      typeof left === "number"
        ? left - right
        : left.localeCompare(right, "en", { sensitivity: "base", numeric: true });
    return result * (direction === "descending" ? -1 : 1);
  });
}
