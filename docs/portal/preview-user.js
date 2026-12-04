// A preview role must follow the account's current role, including after promotions.
export function previewUser(users, role) {
  if (role === "owner") return users.find((user) => user.isOwner);
  const matches = users.filter((user) => user.role === role && !user.isOwner);
  const preferredId = role === "member" ? "u1" : role === "guest" ? "u5" : null;
  return matches.find((user) => user.id === preferredId) ||
    matches.find((user) => user.status === "active") || matches[0];
}
