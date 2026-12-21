const form = document.getElementById("booking-form");
const dateInput = form.elements.date;
const slotInput = form.elements.slot;
const slotsContainer = document.getElementById("slots");
const statusEl = document.getElementById("form-status");
const submitBtn = document.getElementById("submit-btn");

const DEFAULT_SLOTS = ["09:00", "10:30", "12:00", "14:30", "16:00", "17:30"];
const today = new Date().toISOString().slice(0, 10);
dateInput.min = today;
dateInput.value = today;

async function loadSlots(dateStr) {
  slotsContainer.innerHTML = "<span class='muted'>Consultando agenda...</span>";
  slotInput.value = "";
  try {
    const res = await fetch(`/api/reservas?date=${encodeURIComponent(dateStr)}`);
    const data = await res.json();
    const busy = new Set(data.busySlots || []);
    renderSlots(busy);
  } catch {
    renderSlots(new Set());
  }
}

function renderSlots(busySet) {
  slotsContainer.innerHTML = "";
  for (const time of DEFAULT_SLOTS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn--ghost slot-btn";
    btn.textContent = time;
    btn.disabled = busySet.has(time);
    btn.addEventListener("click", () => {
      slotsContainer.querySelectorAll(".slot-btn").forEach((el) => el.classList.remove("is-selected"));
      btn.classList.add("is-selected");
      slotInput.value = time;
    });
    slotsContainer.appendChild(btn);
  }
}

dateInput.addEventListener("change", () => loadSlots(dateInput.value));
loadSlots(dateInput.value);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!slotInput.value) {
    statusEl.textContent = "Selecciona un bloque horario.";
    return;
  }
  submitBtn.disabled = true;
  statusEl.textContent = "Agendando en Google Calendar...";

  const payload = Object.fromEntries(new FormData(form).entries());
  try {
    const res = await fetch("/api/reservas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "No se pudo agendar");

    statusEl.textContent = `Hora confirmada para ${payload.date} a las ${payload.slot}.`;
    form.reset();
    dateInput.value = today;
    await loadSlots(today);
  } catch (err) {
    statusEl.textContent = err.message;
  } finally {
    submitBtn.disabled = false;
  }
});