(() => {
  const form = document.getElementById("booking-form");
  if (!form) return;

  const dateInput = form.querySelector('input[name="date"]');
  const slotInput = form.querySelector('input[name="slot"]');
  const slotsContainer = document.getElementById("slots");
  const statusEl = document.getElementById("form-status");
  const submitBtn = document.getElementById("submit-btn");
  const waConfirm = document.getElementById("wa-confirm");

  function getTodaySantiagoStr() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }

  function getNextBusinessDates(count = 5) {
    const dates = [];
    const [y, m, d] = getTodaySantiagoStr().split("-").map(Number);
    const cursor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

    while (dates.length < count) {
      const weekday = cursor.getUTCDay(); // 0 = domingo, 6 = sábado
      if (weekday !== 0 && weekday !== 6) {
        dates.push(cursor.toISOString().slice(0, 10));
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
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

  async function loadSlots(dateStr) {
    if (!allowedDates.includes(dateStr)) {
      dateInput.value = allowedDates[0];
      setStatus("Solo se agenda de lunes a viernes (próximos 5 días hábiles).", true);
      dateStr = allowedDates[0];
    } else {
      setStatus("Cargando horarios...");
    }

    slotsContainer.innerHTML = "";
    clearSelectedSlot();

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

      renderSlots(data.slots || []);
      setStatus(data.error ? data.error : "", Boolean(data.error));
    } catch {
      setStatus("Error de conexión al consultar disponibilidad.", true);
    }
  }

  dateInput.addEventListener("change", () => {
    loadSlots(dateInput.value);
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
      waConfirm.href = `https://wa.me/56900000000?text=${waText}`;
      waConfirm.hidden = false;

      form.elements.notes.value = "";
      await loadSlots(payload.date);
    } catch {
      setStatus("Error de conexión al confirmar la reserva.", true);
    } finally {
      submitBtn.disabled = false;
    }
  });

  loadSlots(dateInput.value);
})();