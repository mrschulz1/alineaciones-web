const REDIRECTS_301 = {
  "/contact-1": "/contacto/",
  "/contact-1/": "/contacto/",
  "/service-page/alineaci%C3%B3n-y-balanceo": "/servicios/alineacion-y-balanceo/",
  "/service-page/alineación-y-balanceo": "/servicios/alineacion-y-balanceo/",
};

const DURATIONS = {
  "Alineación 3D y Geometría": 30,
  "Cuadratura de Chasis": 30,
  "Tren Delantero y Suspensión": 30,
};

const ALL_SLOTS = ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"];
const BUSINESS_DAYS_WINDOW = 5;
const MIN_ADVANCE_HOURS = 3;
const MIN_ADVANCE_MS = MIN_ADVANCE_HOURS * 60 * 60 * 1000;

// Feriados nacionales de Chile (2026 y 2027) para bloqueo de agenda
const CHILE_HOLIDAYS = new Set([
  // 2026
  "2026-01-01",
  "2026-04-03",
  "2026-04-04",
  "2026-05-01",
  "2026-05-21",
  "2026-06-21",
  "2026-06-29",
  "2026-07-16",
  "2026-08-15",
  "2026-09-18",
  "2026-09-19",
  "2026-10-12",
  "2026-10-31",
  "2026-11-01",
  "2026-12-08",
  "2026-12-25",
  // 2027
  "2027-01-01",
  "2027-03-26",
  "2027-03-27",
  "2027-05-01",
  "2027-05-21",
  "2027-06-21",
  "2027-06-28",
  "2027-07-16",
  "2027-08-15",
  "2027-09-17",
  "2027-09-18",
  "2027-09-19",
  "2027-10-11",
  "2027-10-31",
  "2027-11-01",
  "2027-12-08",
  "2027-12-25",
]);

function getTodaySantiagoDateStr() {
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

function toChileIsoOffset(dateStr, timeStr) {
  return `${dateStr}T${timeStr}:00${getChileOffset(dateStr, timeStr)}`;
}

function formatChileIsoFromMs(ms, fallbackDateStr) {
  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "00";
  const datePart = `${get("year")}-${get("month")}-${get("day")}` || fallbackDateStr;
  const timePart = `${get("hour")}:${get("minute")}:${get("second")}`;
  const offset = getChileOffset(datePart, `${get("hour")}:${get("minute")}`);
  return `${datePart}T${timePart}${offset}`;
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
    (slot) => new Date(toChileIsoOffset(dateStr, slot)).getTime() >= minAllowedMs
  );
}

function getNextBusinessDates(count = BUSINESS_DAYS_WINDOW, nowMs = Date.now()) {
  const dates = [];
  const [y, m, d] = getTodaySantiagoDateStr().split("-").map(Number);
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

async function getGoogleAccessToken(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN) {
    throw new Error("Faltan secretos OAuth de Google en el Worker");
  }

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });

  const json = await resp.json();
  if (!resp.ok || !json.access_token) {
    throw new Error(`OAuth Google falló: ${json.error_description || json.error || resp.status}`);
  }
  return json.access_token;
}

function computeSlotsForDate(dateStr, busyIntervals, nowMs = Date.now()) {
  if (isWeekendOrHoliday(dateStr)) {
    return { slots: [], busySlots: [...ALL_SLOTS] };
  }
  const minAllowedMs = nowMs + MIN_ADVANCE_MS;
  const busySlots = ALL_SLOTS.filter((slot) => {
    const start = new Date(toChileIsoOffset(dateStr, slot)).getTime();
    if (start < minAllowedMs) return true; // bloqueado por anticipación < 3 h
    const end = start + 30 * 60 * 1000;
    return busyIntervals.some(
      (b) => start < new Date(b.end).getTime() && end > new Date(b.start).getTime()
    );
  });
  const slots = ALL_SLOTS.filter((slot) => !busySlots.includes(slot));
  return { slots, busySlots };
}

export async function handleReservasApi(request, env) {
  const url = new URL(request.url);
  const calendarId = env.GOOGLE_CALENDAR_ID || "primary";
  const calIdEncoded = encodeURIComponent(calendarId);
  const nowMs = Date.now();
  const allowedDates = getNextBusinessDates(BUSINESS_DAYS_WINDOW, nowMs);

  try {
    const token = await getGoogleAccessToken(env);

    if (request.method === "GET") {
      const requestedDate = url.searchParams.get("date");
      const firstDate = allowedDates[0];
      const lastDate = allowedDates[allowedDates.length - 1];

      const fbRes = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          timeMin: toChileIsoOffset(firstDate, "09:30"),
          timeMax: toChileIsoOffset(lastDate, "13:30"),
          timeZone: "America/Santiago",
          items: [{ id: calendarId }],
        }),
      });

      const fb = await fbRes.json();
      if (!fbRes.ok) {
        return Response.json(
          { error: fb.error?.message || "Error consultando disponibilidad en Google Calendar" },
          { status: 502 }
        );
      }

      const busy = fb.calendars?.[calendarId]?.busy || [];
      const availabilityByDay = allowedDates.map((dateStr) => {
        const { slots, busySlots } = computeSlotsForDate(dateStr, busy, nowMs);
        return {
          date: dateStr,
          availableCount: slots.length,
          slots,
          busySlots,
        };
      });

      const firstAvailable = availabilityByDay.find((d) => d.availableCount > 0);
      const defaultDate = firstAvailable ? firstAvailable.date : allowedDates[0];

      const isRequestedValid =
        requestedDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) &&
        allowedDates.includes(requestedDate);
      const selectedDate = isRequestedValid ? requestedDate : defaultDate;
      const selectedDay =
        availabilityByDay.find((d) => d.date === selectedDate) || availabilityByDay[0];

      return Response.json({
        date: selectedDate,
        defaultDate,
        slots: selectedDay.slots,
        busySlots: selectedDay.busySlots,
        allowedDates,
        availabilityByDay,
      });
    }

    if (request.method === "POST") {
      const body = await request.json();
      const { service, date, slot, name, phone, vehicle, plate = "", notes = "" } = body;

      if (!service || !date || !slot || !name || !phone || !vehicle) {
        return Response.json({ error: "Faltan campos obligatorios" }, { status: 400 });
      }

      if (!allowedDates.includes(date) || isWeekendOrHoliday(date)) {
        return Response.json(
          { error: "Fecha no disponible (feriado, fin de semana o fuera de los 5 días hábiles)." },
          { status: 400 }
        );
      }

      if (!ALL_SLOTS.includes(slot)) {
        return Response.json(
          { error: "Horario inválido. Elige un bloque entre 10:00 y 12:30." },
          { status: 400 }
        );
      }

      const startIso = toChileIsoOffset(date, slot);
      const startMs = new Date(startIso).getTime();
      if (startMs < Date.now() + MIN_ADVANCE_MS) {
        return Response.json(
          { error: `Debes agendar con al menos ${MIN_ADVANCE_HOURS} horas de anticipación.` },
          { status: 400 }
        );
      }

      const durationMin = DURATIONS[service] || 30;
      const endMs = startMs + durationMin * 60 * 1000;
      const endIso = formatChileIsoFromMs(endMs, date);

      // Verifica que el bloque siga libre (solo 1 cliente por hora y servicio)
      const checkRes = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          timeMin: startIso,
          timeMax: endIso,
          timeZone: "America/Santiago",
          items: [{ id: calendarId }],
        }),
      });

      const checkData = await checkRes.json();
      if (!checkRes.ok) {
        return Response.json(
          { error: checkData.error?.message || "No se pudo verificar disponibilidad" },
          { status: 502 }
        );
      }

      const existingBusy = checkData.calendars?.[calendarId]?.busy || [];
      if (existingBusy.length > 0) {
        return Response.json(
          { error: "Ese horario ya fue tomado por otro cliente. Elige otro bloque." },
          { status: 409 }
        );
      }

      const eventRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calIdEncoded}/events`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            summary: `${service} — ${vehicle}${plate ? ` (${plate})` : ""}`,
            description: [
              `Cliente: ${name}`,
              `Teléfono/WhatsApp: ${phone}`,
              `Vehículo: ${vehicle}`,
              plate ? `Patente: ${plate}` : "",
              notes ? `Notas: ${notes}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
            start: { dateTime: startIso, timeZone: "America/Santiago" },
            end: { dateTime: endIso, timeZone: "America/Santiago" },
            transparency: "opaque",
          }),
        }
      );

      const created = await eventRes.json();
      if (!eventRes.ok) {
        return Response.json(
          { error: created.error?.message || "No se pudo crear el evento en Calendar" },
          { status: 502 }
        );
      }

      return Response.json({ ok: true, eventId: created.id, htmlLink: created.htmlLink });
    }

    return new Response("Method Not Allowed", { status: 405 });
  } catch (err) {
    return Response.json({ error: err?.message || "Error interno del servidor" }, { status: 500 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/reservas") {
      return handleReservasApi(request, env);
    }

    let decodedPath = url.pathname;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {}

    const target = REDIRECTS_301[url.pathname] || REDIRECTS_301[decodedPath];
    if (target) {
      return Response.redirect(new URL(target, url.origin).toString(), 301);
    }

    return env.ASSETS.fetch(request);
  },
};