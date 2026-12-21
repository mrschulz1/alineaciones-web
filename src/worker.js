const REDIRECTS_301 = {
  "/contact-1": "/contacto/",
  "/contact-1/": "/contacto/",
  "/service-page/alineaci%C3%B3n-y-balanceo": "/servicios/alineacion-y-balanceo/",
  "/service-page/alineación-y-balanceo": "/servicios/alineacion-y-balanceo/",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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
const DURATIONS = {
  "Alineación 3D y Geometría": 60,
  "Cuadratura de Chasis": 120,
  "Tren Delantero y Suspensión": 90,
};

function base64url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getGoogleAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64url(JSON.stringify({
    iss: env.GOOGLE_CLIENT_EMAIL,
    scope: "https://www.googleapis.com/auth/calendar",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claim}`;

  const pem = env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const keyBytes = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${base64url(new Uint8Array(sig))}`;

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-assertion",
      assertion: jwt,
    }),
  });
  const json = await resp.json();
  if (!resp.ok) throw new Error("Error autenticando con Google Calendar");
  return json.access_token;
}

function toChileIsoOffset(dateStr, timeStr) {
  // Usa Intl para respetar horario de verano/invierno de Chile en el momento exacto
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const approx = new Date(Date.UTC(y, m - 1, d, hh + 3, mm, 0));
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    timeZoneName: "shortOffset",
    hour12: false,
  }).formatToParts(approx);
  const tz = parts.find((p) => p.type === "timeZoneName")?.value || "GMT-3";
  const match = tz.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/i);
  const sign = match?.[1]?.startsWith("-") ? "-" : "+";
  const hrs = String(Math.abs(Number(match?.[1] || 3))).padStart(2, "0");
  const mins = match?.[2] || "00";
  return `${dateStr}T${timeStr}:00${sign}${hrs}:${mins}`;
}

export async function handleReservasApi(request, env) {
  const url = new URL(request.url);
  const token = await getGoogleAccessToken(env);
  const calId = encodeURIComponent(env.GOOGLE_CALENDAR_ID);

  if (request.method === "GET") {
    const date = url.searchParams.get("date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) {
      return Response.json({ error: "Fecha inválida" }, { status: 400 });
    }
    const timeMin = toChileIsoOffset(date, "08:30");
    const timeMax = toChileIsoOffset(date, "19:00");

    const fbRes = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        timeMin,
        timeMax,
        timeZone: "America/Santiago",
        items: [{ id: env.GOOGLE_CALENDAR_ID }],
      }),
    });
    const fb = await fbRes.json();
    const busy = fb.calendars?.[env.GOOGLE_CALENDAR_ID]?.busy || [];
    const busySlots = ["09:00", "10:30", "12:00", "14:30", "16:00", "17:30"].filter((slot) => {
      const start = new Date(toChileIsoOffset(date, slot)).getTime();
      const end = start + 60 * 60 * 1000;
      return busy.some((b) => start < new Date(b.end).getTime() && end > new Date(b.start).getTime());
    });
    return Response.json({ busySlots });
  }

  if (request.method === "POST") {
    const body = await request.json();
    const { service, date, slot, name, phone, vehicle, plate = "", notes = "" } = body;
    if (!service || !date || !slot || !name || !phone || !vehicle) {
      return Response.json({ error: "Faltan campos obligatorios" }, { status: 400 });
    }

    const durationMin = DURATIONS[service] || 60;
    const startIso = toChileIsoOffset(date, slot);
    const endDate = new Date(new Date(startIso).getTime() + durationMin * 60 * 1000);
    const endIso = endDate.toISOString();

    const eventRes = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        summary: `${service} — ${vehicle}${plate ? ` (${plate})` : ""}`,
        description: [
          `Cliente: ${name}`,
          `Teléfono/WhatsApp: ${phone}`,
          `Vehículo: ${vehicle}`,
          plate ? `Patente: ${plate}` : "",
          notes ? `Notas: ${notes}` : "",
        ].filter(Boolean).join("\n"),
        start: { dateTime: startIso, timeZone: "America/Santiago" },
        end: { dateTime: endIso, timeZone: "America/Santiago" },
      }),
    });

    const created = await eventRes.json();
    if (!eventRes.ok) {
      return Response.json({ error: "No se pudo crear el evento en Calendar" }, { status: 502 });
    }
    return Response.json({ ok: true, eventId: created.id, htmlLink: created.htmlLink });
  }

  return new Response("Method Not Allowed", { status: 405 });
}