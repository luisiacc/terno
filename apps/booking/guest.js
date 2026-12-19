const es = navigator.language.startsWith("es");
document.documentElement.lang = es ? "es" : "en";
const t = (en, spanish) => es ? spanish : en;
const status = document.querySelector("#status");
const panel = document.querySelector("section");
const title = document.querySelector("h1");
const [id, initial] = location.hash.slice(1).split("/");
let secret = initial;
let sending = false;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const fmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const when = (slot) => fmt.formatRange(new Date(slot.startMs), new Date(slot.endMs));
async function request(action, data = {}) {
  const res = await fetch("/guest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, secret, action, ...data }) });
  if (!res.ok) throw new Error("unavailable");
  return res.json();
}
function add(tag, label) {
  const node = document.createElement(tag);
  node.textContent = label;
  panel.append(node);
  return node;
}
async function render(action, data) {
  if (sending) return;
  sending = true;
  try {
    if (action) {
      const result = await request(action, data);
      secret = result.secret;
      history.replaceState(null, "", "#" + id + (secret ? "/" + secret : ""));
    }
    const { slots, booking, revision } = await request("view");
    panel.replaceChildren();
    title.textContent = booking ? when(booking) : t("Choose a time", "Elige un horario");
    status.textContent = booking ? (booking.confirmed ? t("Confirmed", "Confirmada") : t("Pending organizer confirmation", "Pendiente de confirmación")) :
      action === "cancel" ? t("Cancelled", "Cancelada") : t("Your email will be shared with the organizer. Requests expire after 24 hours or at the start time, whichever comes first.", "El organizador verá tu correo. Las solicitudes vencen en 24 horas o al inicio de la cita, lo que ocurra primero.");
    let input;
    if (booking) {
      add("p", t("Keep this private link to check, reschedule or cancel. A change releases the original time.", "Guarda este enlace privado para consultar, cambiar o cancelar. Un cambio libera el horario original."));
      add("button", t("Cancel booking", "Cancelar cita")).onclick = () => render("cancel", { version: booking.version });
    } else {
      const label = add("label", t("Email", "Correo electrónico"));
      input = document.createElement("input");
      input.type = "email";
      input.required = true;
      input.maxLength = 254;
      label.append(input);
    }
    add("p", zone);
    const alternatives = slots.filter((s) => s.startMs !== booking?.startMs);
    if (!alternatives.length) add("p", t("No other openings", "No hay otros horarios"));
    for (const s of alternatives) {
      const prefix = booking ? t("Move to ", "Mover a ") : t("Request ", "Solicitar ");
      add("button", prefix + when(s)).onclick = () => {
        if (input && !input.reportValidity()) return;
        void render("request", { startMs: s.startMs, contact: input?.value, revision, version: booking?.version });
      };
    }
  } catch {
    status.textContent = t("The link or time may no longer be available. Refresh to check.", "Es posible que el enlace o el horario haya caducado. Actualiza para comprobarlo.");
  } finally { sending = false; }
}
void render();
