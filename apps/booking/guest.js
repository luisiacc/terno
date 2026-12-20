const es = navigator.language.startsWith("es");
document.documentElement.lang = es ? "es" : "en";
const t = (en, spanish) => es ? spanish : en;
const status = document.querySelector("#status");
const notice = document.querySelector("#notice");
const panel = document.querySelector("#booking");
const review = document.querySelector("dialog");
const confirm = document.querySelector("#confirm");
const [id, initial] = location.hash.slice(1).split("/");
let secret = initial;

const format = (options) => new Intl.DateTimeFormat(undefined, options);
const date = format({ weekday: "long", month: "long", day: "numeric", year: "numeric" });
const month = format({ month: "short" });
const day = format({ day: "numeric" });
const clock = format({ hour: "numeric", minute: "2-digit" });
const zoned = format({ hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset" });
const zoneId = clock.resolvedOptions().timeZone;
const zone = zoneId.startsWith("Etc/GMT") ? zoned.formatToParts(Date.now()).find((p) => p.type === "timeZoneName").value
  : zoneId.split("/").at(-1).replaceAll("_", " ");
const expiry = t("Requests expire after 24 hours or at the start time, whichever comes first.",
  "Las solicitudes vencen en 24 horas o al inicio de la cita, lo que ocurra primero.");
const link = () => location.origin + location.pathname + "#" + id + (secret ? "/" + secret : "");

// Include offsets on transition days, when the same wall time can occur twice.
function interval({ startMs, endMs }) {
  const start = new Date(startMs);
  const end = new Date(endMs);
  const overnight = date.format(start) !== date.format(end);
  const midnight = new Date(start);
  const finish = new Date(end);
  midnight.setHours(0, 0, 0, 0);
  finish.setHours(24, 0, 0, 0);
  const offsets = midnight.getTimezoneOffset() !== finish.getTimezoneOffset();
  if (!overnight && !offsets) return clock.formatRange(start, end);
  const time = offsets ? zoned : clock;
  return time.format(start) + " – " + (overnight ? date.format(end) + ", " : "") + time.format(end);
}
const when = (slot) => date.format(slot.startMs) + ", " + interval(slot);

async function request(action, data) {
  const res = await fetch("/guest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, secret, action, ...data }) });
  if (res.status === 409 && action !== "view") return null;
  if (!res.ok) throw new Error("unavailable");
  return res.json();
}
function add(parent, tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  parent.append(node);
  return node;
}

function summary(booking) {
  const row = add(panel, "div", "", "summary");
  if (booking) {
    const tile = add(row, "div", "", "tile");
    tile.setAttribute("aria-hidden", "true");
    add(tile, "span", month.format(booking.startMs).replace(/\.$/, ""));
    tile.append(day.format(booking.startMs));
  }
  const info = add(row, "div");
  if (booking) add(info, "div", date.format(booking.startMs), "date");
  const title = add(info, "h1", booking ? interval(booking) : t("Choose a time", "Elige un horario"));
  title.tabIndex = -1;
  if (booking) title.setAttribute("aria-label", when(booking));
  const duration = booking ? Math.round((booking.endMs - booking.startMs) / 60000) + " min · " : "";
  add(info, "p", duration + (booking ? zone : t("Local time · ", "Hora local · ") + zone));
  return title;
}

function privateLink() {
  const row = add(panel, "div", "", "private");
  const help = add(row, "p", t("Save this link to manage your booking. No email will be sent.",
    "Guarda este enlace privado para gestionar tu cita. No recibirás un correo."));
  help.setAttribute("role", "status");
  add(row, "button", t("Copy private link", "Copiar enlace privado")).onclick = async () => {
    try {
      await navigator.clipboard.writeText(link());
      help.textContent = t("Private link copied. Anyone with it can change your booking.", "Enlace copiado. Quien lo tenga podrá cambiar tu cita.");
    } catch {
      help.textContent = t("Copy the private link from your browser’s address bar.", "Copia el enlace privado de la barra de direcciones.");
    }
  };
}

function show({ slots, booking, revision }, email, cancelled) {
  panel.replaceChildren();
  status.textContent = booking ? (booking.confirmed ? t("Confirmed", "Confirmada") : t("Awaiting confirmation", "Pendiente de confirmación"))
    : cancelled ? t("Booking cancelled", "Cita cancelada") : "";
  status.classList.toggle("done", !!booking?.confirmed || cancelled);
  const title = summary(booking);
  if (booking) privateLink();
  const section = add(panel, "section");
  let input;
  const started = booking && booking.startMs <= Date.now();
  const choices = started ? [] : slots.filter((s) => s.startMs !== booking?.startMs).sort((a, b) => a.startMs - b.startMs);
  const sameDay = booking && choices.length && choices.every((s) => date.format(s.startMs) === date.format(booking.startMs));
  if (booking) {
    add(section, "h2", sameDay ? t("Other times that day", "Otros horarios ese día") : t("Reschedule", "Cambiar horario"));
  } else if (choices.length) {
    const label = add(section, "label", t("Your email", "Tu correo electrónico"));
    input = add(label, "input");
    input.type = "email";
    input.autocomplete = "email";
    input.required = true;
    input.pattern = ".+@.+[.].+"; // The publication service requires a dotted domain.
    input.title = t("Include the full domain, like name@example.org.", "Incluye el dominio completo, como nombre@example.org.");
    input.maxLength = 254;
    input.value = email;
    add(section, "p", t("The organizer will see your email.", "El organizador verá tu correo."));
    add(section, "h2", t("Available times", "Horarios disponibles"));
  }
  if (!choices.length) {
    add(section, "p", started ? t("This booking has already started.", "Esta cita ya comenzó.")
      : booking ? t("No other times are available.", "No hay otros horarios disponibles.")
        : t("No times are available. Check back later.", "No hay horarios disponibles. Vuelve más tarde."));
  }
  for (const [label, times] of Map.groupBy(choices, (s) => date.format(s.startMs))) {
    if (!sameDay) add(section, "h3", label);
    const grid = add(section, "div", "", "times");
    for (const slot of times) {
      const button = add(grid, "button", interval(slot));
      button.setAttribute("aria-label", (booking ? t("Move to ", "Mover a ") : t("Request ", "Solicitar ")) + when(slot));
      button.onclick = () => {
        if (input && !input.reportValidity()) return;
        ask(booking, slot, revision, input?.value);
      };
    }
  }
  if (booking) add(add(panel, "footer"), "button", t("Cancel booking", "Cancelar cita"), "cancel").onclick = () => ask(booking);
  else if (choices.length) add(add(panel, "footer"), "p", expiry);
  return title;
}

document.querySelector("#back").onclick = () => review.close();
function ask(booking, slot, revision, contact) {
  const started = () => slot && booking && booking.startMs <= Date.now();
  if (started()) return void refresh();
  document.querySelector("#question").textContent = !slot ? t("Cancel this booking?", "¿Cancelar esta cita?")
    : booking ? t("Move this booking?", "¿Cambiar esta cita?") : t("Request this time?", "¿Solicitar este horario?");
  const details = document.querySelector("#details");
  details.replaceChildren();
  const proposed = slot ?? booking;
  if (booking && slot) {
    const previous = add(details, "div", "", "previous");
    add(previous, "p", t("Current time", "Horario actual"));
    add(previous, "div", when(booking));
  }
  const choice = add(details, "div");
  add(choice, "p", date.format(proposed.startMs) + " · " + zone);
  add(choice, "strong", interval(proposed));
  if (contact) add(details, "p", contact);
  if (slot) {
    if (booking) add(details, "p", t("This releases your current time. The organizer must confirm the new time.",
      "Se liberará tu horario actual. El organizador debe confirmar el nuevo horario."));
    add(details, "p", expiry);
  } else {
    add(details, "p", t("This releases your time and deactivates your private link.", "Se liberará tu horario y se desactivará tu enlace privado."));
  }
  document.querySelector("#back").textContent = booking ? t("Keep booking", "Mantener cita") : t("Back", "Volver");
  confirm.textContent = !slot ? t("Cancel booking", "Cancelar cita") : booking ? t("Request new time", "Solicitar nuevo horario") : t("Request booking", "Solicitar cita");
  confirm.className = slot ? "" : "cancel";
  confirm.onclick = () => {
    review.close();
    if (started()) return void refresh();
    void refresh(slot ? "request" : "cancel", { startMs: slot?.startMs, contact, revision, version: booking?.version });
  };
  review.showModal();
}

async function refresh(action, data) {
  panel.inert = true;
  notice.textContent = "";
  let changed = false;
  if (action) {
    status.classList.remove("done");
    status.textContent = t("Updating…", "Actualizando…");
    try {
      const result = await request(action, data);
      if (result) {
        secret = result.secret;
        history.replaceState(null, "", link());
        changed = true;
      } else {
        notice.textContent = t("The booking or availability changed. Review the updated times below.",
          "La cita o la disponibilidad cambió. Revisa los horarios actualizados.");
      }
    } catch {
      // The server might have committed the change before the response was lost.
      panel.replaceChildren();
      status.textContent = "";
      notice.textContent = t("We couldn’t verify the change. Please contact the organizer before making another request.",
        "No pudimos verificar el cambio. Contacta al organizador antes de enviar otra solicitud.");
      return;
    }
  }
  try {
    const view = await request("view");
    const title = show(view, changed ? "" : data?.contact ?? "", changed && action === "cancel");
    panel.inert = false;
    if (action) title.focus();
  } catch {
    panel.replaceChildren();
    status.textContent = "";
    notice.textContent = changed ? t("Change saved. Refresh to see the latest details.", "Cambio guardado. Actualiza para ver los detalles.")
      : t("We couldn’t load this link. Refresh or ask the organizer for a new link.", "No pudimos abrir el enlace. Actualiza o pide otro al organizador.");
  }
}
window.addEventListener("hashchange", () => location.reload());
void refresh();
