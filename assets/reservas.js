const form = document.getElementById("booking-form");
const dateInput = form.elements.date;
const slotInput = form.elements.slot;
const slotsContainer = document.getElementById("slots");
const statusEl = document.getElementById("form-status");
const submitBtn = document.getElementById("submit-btn");
const waConfirm = document.getElementById("wa-confirm");

const DEFAULT_SLOTS = ["09:00", "10:30", "12:00", "14:30", "16:00", "17:30"];
const WORKSHOP_WA = "56900000000"; // Reemplaza por el número real del taller

const now = new Date();
const localToday = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
dateInput.min = localToday;
dateInput.value = localToday;

async function loadSlots(dateStr) {
  slotsContainer.innerHTML = "<span class='muted'>Consultando agenda...</span>";
  slotInput.value = "";
  try {
    const res = await fetch(`/api/reservas?date=${encodeURIComponent(dateStr)}`);
    if (!res.ok) throw new Error("Fallback local");
    const data = await res.json();
    renderSlots(new Set(data.busySlots || []));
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
      statusEl.textContent = "";
    });
    slotsContainer.appendChild(btn);
  }
}

dateInput.addEventListener("change", () => loadSlots(dateInput.value));
loadSlots(dateInput.value);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  waConfirm.hidden = true;

  if (!slotInput.value) {
    statusEl.textContent = "Selecciona un bloque horario antes de confirmar.";
    return;
  }

  const payload = Object.fromEntries(new FormData(form).entries());
  if (!payload.name?.trim() || !payload.phone?.trim() || !payload.vehicle?.trim()) {
    statusEl.textContent = "Completa nombre, teléfono y vehículo.";
    return;
  }

  submitBtn.disabled = true;
  statusEl.textContent = "Agendando en Google Calendar...";

  try {
    const res = await fetch("/api/reservas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "No se pudo agendar");

    const msg = encodeURIComponent(
      `Hola, confirmé mi hora en Alineaciones Bustamante: ${payload.service} el ${payload.date} a las ${payload.slot} (${payload.vehicle}).`
    );
    waConfirm.href = `https://wa.me/${WORKSHOP_WA}?text=${msg}`;
    waConfirm.hidden = false;

    statusEl.textContent = `Hora confirmada para ${payload.date} a las ${payload.slot}.`;
    form.reset();
    dateInput.value = localToday;
    await loadSlots(localToday);
  } catch (err) {
    statusEl.textContent = err.message;
  } finally {
    submitBtn.disabled = false;
  }
});