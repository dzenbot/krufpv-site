// Defaults preserve existing access; the Owner can explicitly override every item.
export function hasPermission(user, key) {
  const configured = user.permissions?.[key];
  if (typeof configured === "boolean") return configured;
  if (key === "viewProfiles") return user.permissions?.profiles ?? user.role === "admin";
  if (key === "editProfiles") return Boolean(user.isOwner);
  if (key === "rentalBookings") return user.rentalEnabled ?? true;
  if (["waiverRequired", "rpasRequired", "multigpRequired", "becomeMember"].includes(key))
    return true;
  if (key === "directory") return user.role !== "guest";
  if (key === "membershipFeeWaived") {
    return user.permissions?.feeExempt ?? Boolean(user.isOwner);
  }
  if (["roles", "deleteUsers"].includes(key)) return Boolean(user.isOwner);
  return user.role === "admin";
}
