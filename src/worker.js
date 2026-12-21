const REDIRECTS_301 = {
  "/contact-1": "/contacto/",
  "/contact-1/": "/contacto/",
  "/service-page/alineaci%C3%B3n-y-balanceo": "/servicios/alineacion-y-balanceo/",
  "/service-page/alineación-y-balanceo": "/servicios/alineacion-y-balanceo/",
};

const DURATIONS = {
  "Alineación 3D y Geometría": 60,
  "Cuadratura de Chasis": 120,
  "Tren Delantero y Suspensión": 90,
};

const ALL_SLOTS = ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"];
const BUSINESS_DAYS_WINDOW = 5;

function getTodaySantiagoDateStr() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function getNextBusinessDates(count = BUSINESS_DAYS_WINDOW) {
  const dates = [];
  const [y, m, d] = getTodaySantiagoDateStr().split("-").map(Number);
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

export async function handleReservasApi(request, env) {
  const url = new URL(request.url);
  const calendarId = env.GOOGLE_CALENDAR_ID || "primary";
  const calIdEncoded = encodeURIComponent(calendarId);
  const allowedDates = getNextBusinessDates(BUSINESS_DAYS_WINDOW);

  try {
    const token = await getGoogleAccessToken(env);

    if (request.method === "GET") {
      const date = url.searchParams.get("date");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) {
        return Response.json(
          { error: "Fecha inválida", slots: [], busySlots: [], allowedDates },
          { status: 400 }
        );
      }

      if (!allowedDates.includes(date)) {
        return Response.json({
          slots: [],
          busySlots: [],
          allowedDates,
          error: "Solo se agenda de lunes a viernes dentro de los próximos 5 días hábiles.",
        });
      }

      const timeMin = toChileIsoOffset(date, "09:30");
      const timeMax = toChileIsoOffset(date, "13:30");

      const fbRes = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          timeMin,
          timeMax,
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
      const busySlots = ALL_SLOTS.filter((slot) => {
        const start = new Date(toChileIsoOffset(date, slot)).getTime();
        const end = start + 30 * 60 * 1000;
        return busy.some((b) => start < new Date(b.end).getTime() && end > new Date(b.start).getTime());
      });
      const slots = ALL_SLOTS.filter((slot) => !busySlots.includes(slot));

      return Response.json({ slots, busySlots, allowedDates });
    }

    if (request.method === "POST") {
      const body = await request.json();
      const { service, date, slot, name, phone, vehicle, plate = "", notes = "" } = body;

      if (!service || !date || !slot || !name || !phone || !vehicle) {
        return Response.json({ error: "Faltan campos obligatorios" }, { status: 400 });
      }

      if (!allowedDates.includes(date)) {
        return Response.json(
          { error: "Solo se puede agendar de lunes a viernes dentro de los próximos 5 días hábiles." },
          { status: 400 }
        );
      }

      if (!ALL_SLOTS.includes(slot)) {
        return Response.json(
          { error: "Horario inválido. Elige un bloque entre 10:00 y 12:30." },
          { status: 400 }
        );
      }

      const durationMin = DURATIONS[service] || 30;
      const startIso = toChileIsoOffset(date, slot);
      const endMs = new Date(startIso).getTime() + durationMin * 60 * 1000;
      const endIso = formatChileIsoFromMs(endMs, date);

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