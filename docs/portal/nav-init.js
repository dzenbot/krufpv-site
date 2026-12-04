// Set the menu before the first paint; loading portal data must not move its links.
(() => {
  const nav = document.querySelector("#portal-nav");
  const params = new URLSearchParams(location.search);
  let canViewMembers = params.get("dev") === "true";
  try {
    const preview = JSON.parse(sessionStorage.getItem("kru-members-preview-v3"));
    const users = preview?.state?.users || [];
    const user =
      preview?.role === "owner"
        ? users.find((entry) => entry.isOwner)
        : preview?.role === "admin"
          ? users.find((entry) => entry.role === "admin" && !entry.isOwner)
          : users.find((entry) => entry.role === (preview?.role || "member") && entry.status === "active") || users.find((entry) => entry.role === (preview?.role || "member"));
    canViewMembers = canViewMembers && (user?.permissions?.directory ?? preview?.role !== "guest");
  } catch {
    // A fresh preview starts as a regular member.
  }
  const members = nav.querySelector('[data-page="members"]');
  const profile = nav.querySelector('[data-page="profile"]');
  members.hidden = !canViewMembers;
  members.after(profile);
  for (const link of document.querySelectorAll("[data-page]")) {
    if (params.get("dev") === "true") {
      const url = new URL(link.href);
      url.searchParams.set("dev", "true");
      link.href = url;
    }
    if (link.dataset.page === document.body.dataset.view) {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    }
  }
})();
