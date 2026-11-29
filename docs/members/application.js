const panel = document.querySelector(".application-panel");
const form = document.querySelector("#application-form");
const steps = [...form.querySelectorAll("[data-step]")];
const next = form.querySelector("#application-next");
const back = form.querySelector("#application-back");
const submit = form.querySelector("#application-submit");
const dob = form.elements.dob;
const guardian = form.querySelector("#guardian-fields");
// Preview shortcut only; submissions still validate the current step.
const devMode = new URLSearchParams(window.location.search).get("dev") === "true";
let currentStep = 0;

panel.hidden = false;
const today = new Date();
dob.max = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

function toggleField(container, enabled) {
  container.hidden = !enabled;
  container.querySelectorAll("input").forEach((input) => {
    input.disabled = !enabled;
  });
}

function updateEquipment() {
  const equipment = new FormData(form).getAll("equipment");
  toggleField(form.querySelector('[data-equipment="radio"]'),
    equipment.includes("Radio") || equipment.includes("Simulator"));
  toggleField(form.querySelector('[data-equipment="goggles"]'), equipment.includes("Goggles"));
  form.elements.radio.required = equipment.includes("Radio");
  form.elements.goggles.required = equipment.includes("Goggles");
}

function updateInterests() {
  const interests = new FormData(form).getAll("interests");
  toggleField(form.querySelector("#other-interest"), interests.includes("Other"));
}

function updateGuardian() {
  const birth = dob.value ? new Date(dob.value + "T00:00:00") : null;
  let age = birth ? today.getFullYear() - birth.getFullYear() : 0;
  if (birth && (today.getMonth() < birth.getMonth() ||
      (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate()))) {
    age--;
  }
  const required = Boolean(birth && age < 19);
  toggleField(guardian, required);
  guardian.querySelectorAll("input").forEach((input) => { input.required = required; });
}

function validateStep() {
  for (const field of steps[currentStep].querySelectorAll("input, select, textarea")) {
    if (!field.disabled && !field.reportValidity()) {
      return false;
    }
  }
  return true;
}

function renderReview() {
  const review = form.querySelector("#application-review");
  review.replaceChildren();
  const data = new FormData(form);
  const labels = {
    experience: "FPV experience", flying: "Flying experience", building: "Building experience",
    racing: "Race attendance", certificate: "Pilot certificate", equipment: "Equipment",
    radio: "Radio and TX module", goggles: "Goggles", interests: "Interests", otherInterest: "Other interests", notes: "Additional notes",
    firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone", city: "City",
    dob: "Date of birth", callsign: "Callsign", multigp: "MultiGP", occupation: "Occupation", guardianName: "Guardian name",
    guardianEmail: "Guardian email"
  };
  for (const [name, label] of Object.entries(labels)) {
    const values = data.getAll(name).filter((value) => value.trim());
    if (!values.length) continue;
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = values.join(", ");
    review.append(term, detail);
  }
}

function showStep(index) {
  currentStep = index;
  steps.forEach((step, position) => { step.hidden = position !== index; });
  back.hidden = index === 0 || index === 3;
  next.hidden = index >= 2;
  submit.hidden = index !== 2;
  form.querySelector(".application-actions").hidden = index === 3;
  const progress = document.querySelector(".application-progress");
  progress.hidden = index === 3;
  progress.textContent = index < 3 ? `Step ${index + 1} of 3` : "";
  if (index === 2) renderReview();
  steps[index].querySelector("h2[tabindex]").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
}

form.addEventListener("change", (event) => {
  if (event.target.name === "equipment") updateEquipment();
  if (event.target.name === "interests") updateInterests();
  if (event.target === dob) updateGuardian();
});
next.addEventListener("click", () => {
  if (devMode || validateStep()) showStep(currentStep + 1);
});
back.addEventListener("click", () => showStep(currentStep - 1));

// Validate only the visible step; answers stay in the DOM, never in storage.
form.noValidate = true;
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (currentStep === 3) return;
  if (currentStep < 2) {
    if (devMode || validateStep()) showStep(currentStep + 1);
    return;
  }
  if (!validateStep()) return;
  const firstName = form.elements.firstName.value.trim();
  form.querySelector("#application-thanks").textContent = firstName
    ? `Thank you, ${firstName}!`
    : "Thank you, FIRST_NAME!";
  showStep(3);
});
updateEquipment();
updateInterests();
updateGuardian();
