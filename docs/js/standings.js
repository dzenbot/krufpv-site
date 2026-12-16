loadStandings(document.querySelector("#standings"));

async function loadStandings(section) {
  const status = section.querySelector("#standings-status");
  const controls = section.querySelector(".standings-seasons:not(.standings-categories)");
  const categories = section.querySelector(".standings-categories");
  const table = section.querySelector(".standings-table");
  const body = table.querySelector("tbody");
  const headings = table.querySelector("thead tr");
  const sourceLink = section.querySelector(".standings-source");
  const toolbar = section.querySelector(".standings-toolbar");

  function updateSourceLinkLayout() {
    sourceLink.classList.remove("standings-source-overflow");
    if (sourceLink.hidden || window.matchMedia("(max-width: 760px)").matches) {
      return;
    }
    const buttons = categories.getBoundingClientRect();
    const link = sourceLink.getBoundingClientRect();
    if (link.top >= buttons.bottom || toolbar.scrollWidth > toolbar.clientWidth) {
      sourceLink.classList.add("standings-source-overflow");
    }
  }

  window.addEventListener("resize", updateSourceLinkLayout);
  document.fonts?.ready.then(updateSourceLinkLayout);

  let competitions;
  status.classList.add("standings-loading");
  sourceLink.hidden = true;
  section.setAttribute("aria-busy", "true");
  try {
    const response = await fetch("data/standings.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("Standings configuration unavailable");
    ({ competitions } = await response.json());
    if (!Array.isArray(competitions) || !competitions.length ||
        competitions.some((category) => !category.items?.length)) {
      throw new Error("Invalid standings configuration");
    }
  } catch {
    status.classList.replace("standings-loading", "standings-empty");
    status.textContent = "Results unavailable";
    section.setAttribute("aria-busy", "false");
    section.dispatchEvent(new Event("standings:ready"));
    return;
  }
  // Ignore responses from an earlier selection when filters change quickly.
  let selection = 0;
  let loadingMessageTimer;

  async function selectLeaderboard(item, button) {
    const currentSelection = ++selection;
    section.setAttribute("aria-busy", "true");
    window.clearTimeout(loadingMessageTimer);
    for (const control of controls.children) {
      control.setAttribute("aria-pressed", String(control === button));
    }
    table.hidden = true;
    status.classList.remove("standings-empty");
    status.classList.add("standings-loading");
    status.textContent = "";
    // Cached snapshots usually arrive before the loading message is needed.
    loadingMessageTimer = window.setTimeout(() => {
      if (currentSelection === selection) {
        status.textContent = "Loading standings…";
      }
    }, 200);
    table.classList.toggle("qualifier-table", Boolean(item.year));
    const source = section.querySelector(".text-link");
    source.hidden = !item.leaderboardUrl;
    source.href = item.leaderboardUrl || "#";
    updateSourceLinkLayout();

    try {
      const response = await fetch(item.file, {
        cache: "no-cache"
      });
      if (!response.ok) {
        throw new Error("Standings request failed");
      }
      const data = await response.json();
      if (currentSelection !== selection) {
        return;
      }
      window.clearTimeout(loadingMessageTimer);
      status.classList.remove("standings-loading");
      if (!Array.isArray(data.pilots)) {
        throw new Error("Invalid standings");
      }
      const zipper = Boolean(item.zipper);
      let columns = ["Rank", "Pilot", "Races", "Elo", "Points"];

      if (item.year) {
        const rankLabel = item.ctt ? "Canada Rank" : "Global rank";
        const timeLabels = zipper
          ? ["Fastest 3 laps\n(Summer)", "Fastest 3 laps\n(Spring)"]
          : ["Fastest 3 laps"];

        columns = [rankLabel, "Pilot", ...timeLabels];
      }

      const sortHeadings = new Map();
      headings.replaceChildren(
        ...columns.map((label) => {
          const heading = document.createElement("th");
          heading.scope = "col";
          if (!item.year && (label === "Elo" || label === "Points")) {
            const key = label.toLowerCase();
            const sortButton = document.createElement("button");
            sortButton.type = "button";
            sortButton.className = "standings-sort";
            sortButton.textContent = label;
            sortButton.setAttribute("aria-label", `Sort by ${label}, highest first`);
            const arrow = document.createElement("span");
            arrow.textContent = "↓";
            arrow.setAttribute("aria-hidden", "true");
            sortButton.append(arrow);
            sortHeadings.set(key, heading);
            sortButton.addEventListener("click", () => sortRows(key));
            heading.append(sortButton);
            return heading;
          }
          if (["Global rank", "Canada Rank"].includes(label)) {
            heading.classList.add("qualifier-time-heading");
            heading.dataset.mobileLabel = "Rank";
          }
          if (item.year && label.startsWith("Fastest 3 laps")) {
            heading.classList.add("qualifier-time-heading");
            heading.dataset.mobileLabel = label.includes("(Summer)")
              ? "Summer"
              : label.includes("(Spring)")
                ? "Spring"
                : "Fastest 3";
          }
          const lines = label.split("\n");
          lines.forEach((line, index) => {
            if (index) {
              heading.append(document.createElement("br"));
            }

            const text = document.createElement("span");
            text.className = "standings-heading-line";
            text.textContent = line;
            heading.append(text);
          });
          return heading;
        })
      );
      const rows = data.pilots.map((pilot) => {
        let values = [pilot.races, pilot.elo, pilot.points];

        if (zipper) {
          // The export can list Spring or Summer first for an individual pilot.
          values = ["Summer", "Spring"].map((track) => {
            const season = item.year + track;
            let score = null;

            if (pilot.season1 === season) {
              score = pilot.season1Score;
            } else if (pilot.season2 === season) {
              score = pilot.season2Score;
            }

            return formatQualifyingTime(score);
          });
        } else if (item.year) {
          const score = item.ctt ? pilot.fastest3Laps : pilot.season1Score;
          values = [formatQualifyingTime(score)];
        }

        const row = standingRow(pilot, values);

        // Every points leaderboard shares this layout; deltas are optional JSON fields.
        if (!item.year) {
          row.cells[0].classList.add("standings-value-with-change");
          row.cells[row.cells.length - 1].classList.add("standings-value-with-change");
          const movement = pilot.positionChange || 0;
          const pointsEarned = pilot.pointsChange || 0;
          if (movement) {
            const change = document.createElement("span");
            change.className = "standings-change " + (movement > 0 ? "is-up" : "is-down");
            change.textContent = `${movement > 0 ? "↑" : "↓"} ${Math.abs(movement)}`;
            change.setAttribute("aria-label", `${Math.abs(movement)} places ${movement > 0 ? "up" : "down"}`);
            row.cells[0].append(change);
          }

          if (pointsEarned > 0) {
            const pointsChange = document.createElement("span");
            pointsChange.className = "standings-change is-points";
            pointsChange.textContent = `+${pointsEarned}`;
            pointsChange.setAttribute("aria-label", `${pointsEarned} points earned`);
            row.cells[row.cells.length - 1].append(pointsChange);
          }
        }

        return { pilot, row };
      });

      function sortRows(key) {
        for (const [column, heading] of sortHeadings) {
          if (column === key) {
            heading.setAttribute("aria-sort", "descending");
          } else {
            heading.removeAttribute("aria-sort");
          }
        }
        const sorted = [...rows].sort((a, b) =>
          (b.pilot[key] ?? -Infinity) - (a.pilot[key] ?? -Infinity) ||
          a.pilot.position - b.pilot.position
        );
        body.replaceChildren(...sorted.map(({ row }) => row));
      }

      if (sortHeadings.size) {
        sortRows("points");
      } else {
        body.replaceChildren(...rows.map(({ row }) => row));
      }
      table.querySelector("table").setAttribute("aria-label", item.name + " leaderboard");
      table.hidden = data.pilots.length === 0;
      status.classList.toggle("standings-empty", data.pilots.length === 0);
      status.textContent = data.pilots.length ? "" : "No results yet";
    } catch {
      if (currentSelection !== selection) {
        return;
      }
      window.clearTimeout(loadingMessageTimer);
      status.classList.remove("standings-loading");
      table.hidden = true;
      body.replaceChildren();
      status.classList.add("standings-empty");
      status.textContent = "Results unavailable";
    } finally {
      if (currentSelection === selection) {
        section.setAttribute("aria-busy", "false");
        section.dispatchEvent(new Event("standings:ready"));
      }
    }
  }

  function showCompetition(category, season, updateUrl) {
    season = category.seasonAliases?.[season] ?? season;

    const description = section.querySelector(".standings-description");
    description.replaceChildren(
      ...category.description.flatMap((line, index) =>
        index
          ? [document.createElement("br"), document.createTextNode(line)]
          : [document.createTextNode(line)]
      )
    );
    for (const button of categories.children) {
      button.setAttribute("aria-pressed", String(button.dataset.competition === category.key));
    }
    const selected =
      category.items.find((item) => (item.yearKey ?? item.label) === season) ??
      category.items.find((item) => (item.yearKey ?? item.label) === category.defaultSeason) ??
      category.items[0];
    controls.replaceChildren(
      ...category.items.map((item) => {
        const choice = document.createElement("button");
        choice.type = "button";
        choice.textContent = item.label;
        choice.addEventListener("click", () => {
          if (choice.getAttribute("aria-pressed") === "true") {
            return;
          }
          showCompetition(category, item.yearKey ?? item.label, true);
        });
        return choice;
      })
    );
    const index = category.items.indexOf(selected);
    selectLeaderboard(selected, controls.children[index]);
    if (updateUrl) {
      const url = new URL(window.location.href);
      url.searchParams.delete("standings");
      url.searchParams.delete("season");
      url.searchParams.set("s", category.key);
      url.searchParams.set("y", selected.yearKey ?? selected.label);
      url.hash = "standings";
      if (url.href !== window.location.href) {
        window.history.pushState(null, "", url);
      }
    }
  }

  // Shared links and browser history use s (competition) and y (season).
  function restoreSelection() {
    const params = new URLSearchParams(window.location.search);
    const category = competitions.find((item) => item.key === params.get("s")) ?? competitions[0];
    showCompetition(category, params.get("y"), false);
  }

  for (const category of competitions) {
    const button = document.createElement("button");
    button.type = "button";

    const fullLabel = document.createElement("span");
    fullLabel.className = "standings-category-full";
    fullLabel.textContent = category.label;

    const mobileLabel = document.createElement("span");
    mobileLabel.className = "standings-category-mobile";
    mobileLabel.textContent = category.mobileLabel;
    button.append(fullLabel, mobileLabel);
    button.dataset.competition = category.key;
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") {
        return;
      }
      showCompetition(category, null, true);
    });
    categories.append(button);
  }
  window.addEventListener("popstate", restoreSelection);
  restoreSelection();
}

function formatQualifyingTime(score) {
  if (score === null || score === undefined || score === "") {
    return "—";
  }
  const seconds = Number(score);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= 2000000) {
    return "—";
  }
  // Discard sub-millisecond precision from the API without rounding times up.
  const milliseconds = Math.floor(seconds * 1000);
  if (seconds < 60) {
    return (milliseconds / 1000).toFixed(3) + "s";
  }
  return (
    String(Math.floor(milliseconds / 60000)).padStart(2, "0") +
    ":" +
    String(Math.floor(milliseconds / 1000) % 60).padStart(2, "0") +
    "." +
    String(milliseconds % 1000).padStart(3, "0")
  );
}

function standingRow(pilot, values) {
  const row = document.createElement("tr");
  row.insertCell().textContent = pilot.position;

  const name = document.createElement("th");
  name.scope = "row";

  const link = document.createElement("a");
  link.href = "https://www.multigp.com/pilots/view/?pilot=" + encodeURIComponent(pilot.username);
  link.target = "_blank";
  link.rel = "noopener";
  link.title = pilot.username;

  const username = document.createElement("span");
  username.className = "standings-pilot-name";
  username.textContent = pilot.username;
  link.append(username);

  const avatarSlot = document.createElement("span");
  avatarSlot.className = "standings-avatar";
  avatarSlot.setAttribute("aria-hidden", "true");
  const avatarUrl = pilot.profilePictureUrl || pilot.avatar;
  if (avatarUrl?.startsWith("https://")) {
    const avatar = document.createElement("img");
    avatar.src = avatarUrl;
    avatar.alt = "";
    avatar.loading = "lazy";
    avatar.addEventListener("error", () => avatar.remove(), {
      once: true
    });
    avatarSlot.append(avatar);
  }
  link.prepend(avatarSlot);
  name.append(link);
  row.append(name);
  for (const value of values) {
    row.insertCell().textContent = value;
  }
  return row;
}
