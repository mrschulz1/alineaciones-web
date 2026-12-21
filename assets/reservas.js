(() => {
  const form = document.getElementById("booking-form");
  if (!form) return;

  const dateInput = form.querySelector('input[name="date"]');
  const slotInput = form.querySelector('input[name="slot"]');
  const slotsContainer = document.getElementById("slots");
  const statusEl = document.getElementById("form-status");
  const submitBtn = document.getElementById("submit-btn");
  const waConfirm = document.getElementById("wa-confirm");

  const ALL_SLOTS = ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"];
  const MIN_ADVANCE_HOURS = 3;
  const MIN_ADVANCE_MS = MIN_ADVANCE_HOURS * 60 * 60 * 1000;

  const CHILE_HOLIDAYS = new Set([
    // 2026
    "2026-01-01", "2026-04-03", "2026-04-04", "2026-05-01", "2026-05-21",
    "2026-06-21", "2026-06-29", "2026-07-16", "2026-08-15", "2026-09-18",
    "2026-09-19", "2026-10-12", "2026-10-31", "2026-11-01", "2026-12-08",
    "2026-12-25",
    // 2027
    "2027-01-01", "2027-03-26", "2027-03-27", "2027-05-01", "2027-05-21",
    "2027-06-21", "2027-06-28", "2027-07-16", "2027-08-15", "2027-09-17",
    "2027-09-18", "2027-09-19", "2027-10-11", "2027-10-31", "2027-11-01",
    "2027-12-08", "2027-12-25",
  ]);

  const daysSummaryEl = document.createElement("div");
  daysSummaryEl.id = "days-summary";
  daysSummaryEl.className = "days-summary";
  dateInput.closest(".form-step")?.appendChild(daysSummaryEl);

  function getTodaySantiagoStr() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }

  function getChileOffset(dateStr, timeStr = "12:00") {
    const [y, m, d] = dateStr.split("-").map(Number);
    const [hh, mm] = timeStr.split(":").map(Number);
    const approx = new Date(Date.UTC(y, m - 1, d, hh + 3, mm, 0));
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      timeZoneName: "shortOffset",
    }).formatToParts(approx);
    const tz = parts.find((p) => p.type === "timeZoneName")?.value || "GMT-3";
    const match = tz.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/i);
    const sign = match?.[1]?.startsWith("-") ? "-" : "+";
    const hrs = String(Math.abs(Number(match?.[1] || 3))).padStart(2, "0");
    const mins = match?.[2] || "00";
    return `${sign}${hrs}:${mins}`;
  }

  function isWeekendOrHoliday(dateStr) {
    if (CHILE_HOLIDAYS.has(dateStr)) return true;
    const [y, m, d] = dateStr.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
    return weekday === 0 || weekday === 6;
  }

  function hasAnyBookableSlotByTime(dateStr, nowMs = Date.now()) {
    const minAllowedMs = nowMs + MIN_ADVANCE_MS;
    return ALL_SLOTS.some(
      (slot) =>
        new Date(`${dateStr}T${slot}:00${getChileOffset(dateStr, slot)}`).getTime() >= minAllowedMs
    );
  }

  function getNextBusinessDates(count = 5) {
    const dates = [];
    const nowMs = Date.now();
    const [y, m, d] = getTodaySantiagoStr().split("-").map(Number);
    const cursor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    while (dates.length < count) {
      const dateStr = cursor.toISOString().slice(0, 10);
      if (!isWeekendOrHoliday(dateStr) && hasAnyBookableSlotByTime(dateStr, nowMs)) {
        dates.push(dateStr);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
  }

  function formatShortDay(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      weekday: "short",
      day: "numeric",
    }).format(dt);
  }

  let allowedDates = getNextBusinessDates(5);
  dateInput.min = allowedDates[0];
  dateInput.max = allowedDates[allowedDates.length - 1];
  dateInput.value = allowedDates[0];

  function setStatus(message, isError = false) {
    statusEl.textContent = message;
    statusEl.style.color = isError ? "#b91c1c" : "";
  }

  function clearSelectedSlot() {
    slotInput.value = "";
    slotsContainer.querySelectorAll(".slot-btn").forEach((btn) => {
      btn.classList.remove("is-selected");
      btn.setAttribute("aria-pressed", "false");
    });
  }

  function renderDaysSummary(availabilityByDay = [], activeDate) {
    daysSummaryEl.innerHTML = "";
    if (!availabilityByDay.length) return;

    availabilityByDay.forEach((day) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "day-chip" + (day.date === activeDate ? " is-active" : "");
      btn.disabled = day.availableCount === 0;
      const countText = day.availableCount === 0 ? "Sin cupos" : `${day.availableCount} libres`;
      btn.textContent = `${formatShortDay(day.date)} · ${countText}`;
      btn.addEventListener("click", () => {
        dateInput.value = day.date;
        loadSlots(day.date, { autoJump: false });
      });
      daysSummaryEl.appendChild(btn);
    });
  }

  function renderSlots(slots = []) {
    slotsContainer.innerHTML = "";
    clearSelectedSlot();

    if (!slots.length) {
      slotsContainer.innerHTML = '<p class="muted">No hay bloques disponibles para esta fecha.</p>';
      return;
    }

    slots.forEach((slot) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn";
      btn.textContent = slot;
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => {
        clearSelectedSlot();
        btn.classList.add("is-selected");
        btn.setAttribute("aria-pressed", "true");
        slotInput.value = slot;
        setStatus("");
      });
      slotsContainer.appendChild(btn);
    });
  }

  async function loadSlots(dateStr, { autoJump = true } = {}) {
    if (!allowedDates.includes(dateStr) || isWeekendOrHoliday(dateStr)) {
      dateStr = allowedDates[0];
      dateInput.value = dateStr;
      setStatus("Fecha bloqueada (feriado, fin de semana, anticipación < 3 h o fuera de rango).", true);
    } else {
      setStatus("Cargando disponibilidad...");
    }

    try {
      const res = await fetch(`/api/reservas?date=${encodeURIComponent(dateStr)}`);
      const data = await res.json();

      if (Array.isArray(data.allowedDates) && data.allowedDates.length) {
        allowedDates = data.allowedDates;
        dateInput.min = allowedDates[0];
        dateInput.max = allowedDates[allowedDates.length - 1];
      }

      if (!res.ok) {
        setStatus(data.error || "No se pudieron cargar los horarios.", true);
        return;
      }

      let activeDate = data.date || dateStr;
      let slots = data.slots || [];
      let jumpedMsg = "";

      if (autoJump && slots.length === 0 && Array.isArray(data.availabilityByDay)) {
        const nextWithSlots = data.availabilityByDay.find((d) => d.availableCount > 0);
        if (nextWithSlots) {
          activeDate = nextWithSlots.date;
          slots = nextWithSlots.slots;
          jumpedMsg = `Sin cupos el ${dateStr}; se pasó automáticamente al ${formatShortDay(activeDate)} (${activeDate}).`;
        } else {
          jumpedMsg = "No hay cupos disponibles en los próximos 5 días hábiles.";
        }
      }

      dateInput.value = activeDate;
      renderDaysSummary(data.availabilityByDay || [], activeDate);
      renderSlots(slots);
      setStatus(jumpedMsg, slots.length === 0);
    } catch {
      setStatus("Error de conexión al consultar disponibilidad.", true);
    }
  }

  dateInput.addEventListener("change", () => {
    loadSlots(dateInput.value, { autoJump: false });
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    waConfirm.hidden = true;

    const payload = {
      service: form.elements.service.value.trim(),
      date: dateInput.value,
      slot: slotInput.value,
      name: form.elements.name.value.trim(),
      phone: form.elements.phone.value.trim(),
      vehicle: form.elements.vehicle.value.trim(),
      plate: form.elements.plate.value.trim(),
      notes: form.elements.notes.value.trim(),
    };

    if (!payload.slot) {
      setStatus("Selecciona un bloque horario.", true);
      return;
    }

    if (!payload.name || !payload.phone || !payload.vehicle) {
      setStatus("Completa nombre, teléfono y vehículo.", true);
      return;
    }

    submitBtn.disabled = true;
    setStatus("Agendando tu hora...");

    try {
      const res = await fetch("/api/reservas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        setStatus(data.error || "No se pudo confirmar la reserva.", true);
        submitBtn.disabled = false;
        return;
      }

      setStatus(`Reserva confirmada para el ${payload.date} a las ${payload.slot}.`);
      const waText = encodeURIComponent(
        `Hola, acabo de agendar en Alineaciones Bustamante:\n• Servicio: ${payload.service}\n• Fecha: ${payload.date} a las ${payload.slot}\n• Vehículo: ${payload.vehicle}${payload.plate ? ` (${payload.plate})` : ""}`
      );
      waConfirm.href = `https://wa.me/56985779851?text=${waText}`;
      waConfirm.hidden = false;

      form.elements.notes.value = "";
      await loadSlots(payload.date, { autoJump: false });
    } catch {
      setStatus("Error de conexión al confirmar la reserva.", true);
    } finally {
      submitBtn.disabled = false;
    }
  });

  loadSlots(dateInput.value, { autoJump: true });
})();