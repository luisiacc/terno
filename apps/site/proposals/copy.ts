export const concepts = ["Horizon", "Postmark", "Signal", "Focus", "Circle"] as const;
export type Concept = (typeof concepts)[number];

const en = {
  get: "Get Terno free",
  tour: "Explore the app",
  note: "What matters",
  tasks: ["Comment on the Q4 roadmap draft", "Answer Marta about dinner with Alex", "Reply to Priya about the headline"],
  Horizon: ["Email with", "room to breathe.", "Bring every account together in one quiet desktop app. Find any synced message, even offline."],
  Postmark: ["A little less", "in your inbox.", "Terno brings all your mail to one place. With Pro, you get a short list of the messages waiting for you."],
  Signal: ["Find the email", "you almost remember.", "A name, a phrase, part of a receipt. Search across every account as you type, even without Wi-Fi."],
  Focus: ["43 unread.", "3 need you.", "Terno Pro picks out the requests and promises buried in your inbox. Open one, take care of it and mark it done."],
  Circle: ["Put people", "back in email.", "Your accounts in one inbox. With Terno Pro, see what you owe each person and which replies you’re still waiting for."],
  search: "Search without a signal.",
  people: "Pick up where you left off.",
  promises: "Keep your word.",
  replies: "Start with a few words.",
  archive: "Clear a whole stack at once.",
  ask: "Ask your inbox.",
  trust: "Your mail lives on your computer.",
  extras: "Privacy and AI",
};

const es: typeof en = {
  get: "Descargar Terno gratis",
  tour: "Explorar la aplicación",
  note: "Lo que importa",
  tasks: ["Comentar el borrador del próximo trimestre", "Contestar a Marta sobre la cena con Alex", "Responder a Priya sobre el titular"],
  Horizon: ["Dale un respiro", "a tu correo.", "Reúne todas tus cuentas en una aplicación de escritorio. Busca entre tus mensajes sincronizados, incluso sin conexión."],
  Postmark: ["Un poco menos", "en tu bandeja.", "Terno reúne todo tu correo. Con Pro, ves una lista breve de los mensajes que esperan tu respuesta."],
  Signal: ["Encuentra ese correo", "que apenas recuerdas.", "Un nombre, una frase, parte de un recibo. Busca en todas tus cuentas mientras escribes, incluso sin wifi."],
  Focus: ["43 sin leer.", "3 te necesitan.", "Terno Pro encuentra las peticiones y promesas entre tus correos. Abre una, resuélvela y márcala como hecha."],
  Circle: ["Las personas", "primero.", "Todas tus cuentas en una bandeja. Con Terno Pro, ves qué le debes a cada persona y qué respuestas sigues esperando."],
  search: "Busca sin conexión.",
  people: "Retoma la conversación.",
  promises: "Cumple tu palabra.",
  replies: "Empieza con unas palabras.",
  archive: "Archiva todo de una vez.",
  ask: "Pregúntale a tu correo.",
  trust: "Tu correo vive en tu computadora.",
  extras: "Privacidad e IA",
};

export const words = { en, es };
