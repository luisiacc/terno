import type { SiteCopy } from "./en";
import { isLater, POLICY_DATES, type WindowsCopy } from "./windows";

export const es: SiteCopy = {
  lang: "es",
  meta: {
    title: "Terno: tu correo, reducido a lo importante",
    description:
      "Terno es una app de correo para Mac y Linux que te muestra lo importante: ves lo que te necesita y lo cierras. La app de correo es gratis y guarda tu buzón en tu ordenador. Terno Pro añade la IA de «Lo importante».",
  },
  skip: "Ir al contenido",
  calm: {
    hero: {
      title: "Mira lo que te necesita. Y ciérralo.",
      subtitle: "Todas tus cuentas en una bandeja en tu ordenador, con búsqueda mientras escribes, incluso sin conexión. Añade Terno Pro y filtra el ruido para mostrarte lo que importa.",
      tryIt: "Añade Gmail, Outlook, iCloud o IMAP junto a tu app de siempre; el correo de tu móvil sigue al día.",
      note: "La app de correo es gratis; Terno Pro añade la IA.",
      windows: "Lista de espera de Windows",
    },
    phone: {
      lead: "Terno es para Mac y Linux. Abre terno.app en tu ordenador para descargarlo.",
      copy: "Copiar el enlace de descarga",
      copied: "Enlace copiado",
    },
    problem: {
      title: "Alguien te espera. En algún lugar ahí dentro.",
      body: "Lo que te piden se pierde entre recibos. «Lo importante» muestra lo que te necesita, en una línea; ábrelo y, ya resuelto, márcalo como Hecho.",
      ai: "Funciona con IA, con Terno Pro.",
      aiLink: "Qué envía la IA",
    },
    pro: "Con Terno Pro.",
    reasons: {
      replies: {
        title: "Mirar una respuesta en blanco cansa.",
        body: "Di lo que quieres en pocas palabras y Terno escribe la respuesta, con tu estilo cuando lo ha aprendido, lista para editar. No se envía nada hasta que lo envías tú.",
      },
      promises: {
        title: "Las promesas se olvidan. Las respuestas no llegan.",
        body: "Terno busca promesas en lo que envías y pone cada una en tu lista el día que diste, o con aviso a los pocos días. Si esperas respuesta, Seguimientos te avisa, con un seguimiento a un clic.",
      },
      people: {
        title: "Antes de responder, mira qué sigue pendiente.",
        body: "Lo que le debes a alguien, y las respuestas que esperas de esa persona, se reúnen en una página con su nombre, primero lo que lleva más tiempo pendiente.",
      },
      ask: {
        title: "Sabes que la respuesta está ahí, en algún sitio.",
        body: "Recuerdas lo que se dijo, no dónde. Pregunta con tus palabras y recibe la respuesta, con enlaces a los correos que cita.",
      },
      archive: {
        title: "Deja de archivar una y otra vez la misma tienda.",
        body: "Archiva una promoción y, cuando hay más del mismo remitente, Terno te ofrece archivarlos, y los que aún están por llegar. Una regla, no IA.",
      },
      search: {
        title: "Encontrar un recibo no debería obligarte a mirar cada cuenta.",
        body: "Busca en todas tus cuentas y en el archivo mientras escribes. El correo que Terno ha sincronizado está en tu ordenador, así que es rápido, incluso sin conexión.",
      },
      agents: {
        title: "Deja de pegar correos en tus herramientas de IA.",
        body: "Añade Terno a Claude Code, Codex o Claude Desktop con un clic y reinicia la herramienta. Leen tu correo a través de Terno, en este ordenador, y no cambian nada salvo que lo permitas.",
      },
    },
    trust: {
      title: "Deberías saber quién puede leer tu correo.",
      rows: {
        sync: { label: "Tu correo", text: "se sincroniza entre tu ordenador y tu proveedor, nunca por nuestros servidores." },
        pro: { label: "Terno Pro", text: "envía el texto que necesita cada función a su proveedor de IA. Según sus condiciones de API, Anthropic y OpenAI no entrenan con él. Nuestro servidor lo reenvía sin conservarlo." },
        agents: { label: "Herramientas de IA locales", text: "que conectas lo leen a través de Terno, solo con Terno en marcha, y no cambian nada sin tu permiso. Cada una con sus condiciones de privacidad." },
      },
      privacy: "Política de privacidad",
      code: "El código, en GitHub (Business Source License, gratis para correo personal y de trabajo)",
    },
    free: {
      title: "Con la IA apagada, sigue siendo una app de correo completa.",
      body: "Dale el aspecto que quieras: seis diseños y veinticuatro temas de color, claros u oscuros, con plantillas y atajos de teclado para el correo de cada día.",
      looks: { graphite: "El diseño Grafito, claro", nord: "El diseño Lumen con el tema Nord, oscuro" },
    },
    links: { agents: "Qué pueden alcanzar los agentes" },
    agentsArt: {
      label: "Claude Code, Codex y Claude Desktop se conectan por MCP a Terno en este ordenador, y a través de Terno los agentes pueden leer el correo de tus cuentas. Por defecto solo leen, salvo que les des más permisos, y solo con Terno en marcha.",
      computer: "En este ordenador",
      read: "Solo leer",
      more: "Puedes darles más permisos",
      accounts: "Tus cuentas",
      running: "Solo con Terno en marcha",
    },
    agentsAsk: {
      label:
        "Una app de IA en tu ordenador, Claude, ChatGPT o Gemini, respondiendo preguntas sobre tu correo a través de Terno: qué pidieron Marta y Priya esta semana, si Isabella ha pagado, qué hay para el viernes. Lee a través de Terno en este ordenador, solo leer salvo que le des más permisos, y solo con Terno en marcha.",
      foot: "En este ordenador, solo con Terno en marcha",
      pick: "Ejemplo mostrado",
      chats: {
        claude: {
          question: "¿Qué me pidieron Marta y Priya esta semana?",
          lines: [
            { who: "Marta", text: "pregunta si sigue en pie la cena del sábado con Alex.", from: "Personal" },
            { who: "Priya", text: "quiere que el titular salte de línea después de «made» y cambiar la tercera foto por una de la sesión en el taller.", from: "Studio" },
          ],
        },
        chatgpt: {
          question: "¿Ya pagó Isabella la factura?",
          lines: [{ who: "La mitad va en camino.", text: "La envió por transferencia y debería llegar el viernes. El resto llega cuando las páginas de producto estén publicadas.", from: "Studio" }],
        },
        gemini: {
          question: "¿Qué tengo para el viernes?",
          lines: [
            { who: "Theo", text: "quiere tus comentarios sobre el borrador del roadmap del Q4 para el viernes.", from: "Northwind" },
            { who: "Nadia", text: "necesita tus pantallas de onboarding antes de la revisión de diseño del jueves.", from: "Northwind" },
          ],
        },
      },
    },
    closing: {
      title: "Tu correo, hecho a medida.",
      body: "La app de correo es gratis para Mac y Linux. Terno Pro añade la IA.",
    },
  },
  nav: { features: "Funciones", pro: "Pro", pricing: "Precios", faq: "Preguntas", privacy: "Privacidad", source: "Código", download: "Descargar", language: "English", languageHref: "/", languageMenu: "Idioma", sourceOnGithub: "Código fuente en GitHub", home: "Inicio de Terno" },
  hero: {
    title: "El último cliente de correo que probarás.",
    subtitle: "Bandeja unificada. Búsqueda instantánea. Archiva un correo y todos los parecidos se van con él. Totalmente local, sin registrarte. Activa la IA, y Terno lleva la cuenta de lo que te necesita: quién espera tu respuesta, qué prometiste y quién no te ha respondido.",
    news: { tag: "Nuevo", text: "«Lo importante»: solo el correo que te necesita" },
    note: "La app de correo es gratis · Mac (chip de Apple o Intel) y Linux",
  },
  download: {
    mac: "Descargar para Mac",
    macSub: "Chip de Apple o Intel · macOS 13+",
    apple: "Mac con chip de Apple",
    appleSub: "M1 o posterior · casi todos desde 2021",
    intel: "Mac con procesador Intel",
    intelSub: "Casi todos los anteriores a 2021",
    which: "¿No lo sabes? Abre el menú Apple › Acerca de este Mac. Un Mac con chip de Apple muestra «Chip»; uno con Intel, «Procesador».",
    linux: "Descargar para Linux",
    linuxSub: ".deb · .rpm",
    other: "Windows",
    otherSub: "Únete a la lista",
    windows: "Descargar para Windows",
    windowsSub: "Windows 10+ · Microsoft Store",
  },
  whatMatters: {
    name: "Lo importante",
    title: "Cientos de correos. Solo unos pocos te necesitan.",
    body: "«Lo importante» es una vista que lee tu correo a medida que llega y te muestra solo lo que te necesita: la factura que vence el viernes, el cliente que espera tu respuesta, la llamada que dijiste que harías. Una frase clara para cada cosa, con su fecha. Entrada sigue guardándolo todo.",
    benefits: {
      tasks: {
        title: "Una línea clara para cada cosa.",
        body: "«Revisar el borrador de Joaquín.» «Dijiste que llamarías a Emma.» «Javier te escribió sobre la API de pagos.» Cada línea dice qué es y cuándo. Ábrela y el correo está ahí.",
      },
      urgent: {
        title: "Lo urgente, siempre arriba.",
        body: "Primero lo que se te pasó, luego lo que vence hoy y quién espera tu respuesta, después la semana. Lo más urgente siempre es la primera línea.",
      },
      promises: {
        title: "Lo que prometes, cumplido.",
        body: "Escribe «te lo mando el martes» en una respuesta y estará en la lista el martes, para que no se te olvide lo que dijiste que harías.",
      },
      quiet: {
        title: "Lo demás, en silencio.",
        body: "Los boletines y el correo automático de rutina se reúnen en una sola fila al final, y una factura ya pagada o que se paga sola no tiene línea.",
      },
    },
    done: "Pulsa D cuando termines algo y baja a Antes. Cuando no queda nada, te lo dice: «Estás libre hasta las 15:00.»",
    foot: "Haz que Terno se abra en esta vista, o deja fuera una cuenta.",
  },
  features: {
    unified: {
      title: "Todas las cuentas. Una bandeja.",
      body: "Gmail, Outlook y cualquier cuenta IMAP/SMTP: una sola lista. Cada fila muestra de qué cuenta es, para que nunca respondas desde la equivocada.",
      points: ["Gmail, Outlook, cualquier IMAP/SMTP", "Cuentas ilimitadas", "Categorías que las abarcan todas"],
    },
    local: {
      title: "Sin cuenta. Sin nube. Solo tu ordenador.",
      body: "Tu correo se sincroniza entre tu ordenador y tus servidores de correo, nunca a través de los nuestros. Tu correo, las direcciones con las que te escribes y el índice de búsqueda viven en tu ordenador.",
      points: ["Privado desde el primer momento", "Imágenes remotas solo si las pides", "Cero rastreo"],
      map: { computer: "Tu ordenador", kept: { mail: "Correo", contacts: "Direcciones", index: "Índice de búsqueda" }, link: "Sincronización directa", servers: "Tus servidores de correo", providers: "Gmail · Outlook · IMAP", ours: "Ningún servidor de Terno" },
    },
    search: {
      title: "Búsqueda instantánea.",
      body: "Cada mensaje, cada cuenta, cada carpeta, también el archivo. Resultados mientras escribes.",
      points: ["Por persona, asunto o adjunto", "Décadas de correo, sin esperas", "Funciona sin conexión"],
    },
    speed: {
      title: "Nada espera.",
      body: "Cada acción ocurre en cuanto pulsas la tecla. El servidor se pone al día por detrás.",
      points: ["Abre en menos de un segundo", "Ligero con la memoria y la batería", "En silencio cuando no lo usas"],
    },
    triage: {
      title: "Archiva uno. Despeja todos.",
      body: "Archiva una promoción y Terno te ofrece despejar todas las parecidas, y lo que llegue después. Una tecla. Un deshacer.",
      points: ["Por remitente, dominio o lista", "Un filtro para el futuro, en el mismo paso", "Un solo deshacer para todo"],
    },
    codes: {
      title: "Códigos de acceso, a un clic.",
      body: "El código aparece en el propio mensaje. Clic, pegar, listo.",
      points: [],
    },
    themes: {
      title: "Seis diseños. Veinticuatro paletas.",
      body: "Lumen cálido, Atelier editorial, macOS al estilo de Apple Mail, Luma redondeado, Grafito sobrio o Relieve táctil, con cualquier tema de color, de Solarized a Dracula. O trae el tuyo.",
      points: ["Claro y oscuro en todos", "Todos revisados en contraste", "Animaciones que puedes reducir o quitar"],
    },
    snippets: {
      title: "Escríbelo una vez.",
      body: "Guarda las respuestas que envías cada semana. ⌘; inserta una, con el nombre ya puesto.",
      points: [],
    },
    palette: {
      title: "⌘K lo hace todo.",
      body: "Cada acción, carpeta, ajuste y plantilla, a unas letras. Lo que más usas sale primero.",
      points: [],
    },
    agents: {
      title: "Tus agentes de IA, en todos tus buzones.",
      body: "Conecta Claude Code, Codex, Cursor u otra app de tu ordenador que use servidores MCP locales, y podrá buscar y leer todas tus cuentas a través de Terno. Viene activado, solo para leer, y tú decides si los agentes también pueden organizar, también enviar o no conectarse en absoluto.",
      points: ["Claude Code, Codex, Cursor y otras apps MCP locales", "Solo leer hasta que permitas más", "Solo leer, organizar o enviar: tú eliges"],
      demo: {
        you: "Tú",
        agent: "Agente",
        ask: "¿Qué facturas tengo sin pagar? Mira en todas mis cuentas.",
        query: "factura",
        found: "4 conversaciones en 3 cuentas",
        answer: "Quedan tres: Acme Studio, que vence el viernes; Northwind, en tu cuenta del trabajo; y el alquiler del estudio, en la personal.",
      },
    },
    keyboard: {
      title: "Olvídate del ratón.",
      body: "Muévete, archiva, clasifica, responde y deshaz desde el teclado. Pulsa ? para ver todos los atajos.",
      points: [],
    },
    open: {
      title: "No te fíes de nuestra palabra.",
      body: "El código de Terno está en GitHub, con la Business Source License. Mira exactamente qué se guarda y qué viaja por la red.",
      points: [],
      cta: "Leer el código en GitHub",
    },
  },
  pro: {
    price: "US$15 al mes, o US$144 al año (US$12 al mes).",
    guarantee: "Garantía de devolución de 14 días. [Cómo funcionan los reembolsos](/es/terms/#refunds)",
    reply: {
      title: "Respuestas que suenan como tú.",
      body: "Cuando alguien espera tu respuesta, la tienes lista bajo su mensaje, con tu forma de escribir, o unas respuestas para elegir donde solo tú puedes decidir. Después, envía.",
      points: ["Aprende del correo que has enviado", "Marca lo que solo tú puedes decidir", "Convierte unas notas en un correo con ⌘J"],
    },
    ask: {
      title: "Pregunta a tu correo.",
      body: "El código de la puerta, la fecha de renovación, quién dijo que sí. Pregunta con tus palabras y la respuesta llega con enlaces a los correos de donde sale. Tu correo ya está aquí, así que no hay nada que pegar en un chatbot.",
      points: ["Haz otra pregunta sobre lo mismo", "O pídele que archive correo antiguo, y revisa la vista previa antes"],
    },
    followups: {
      title: "¿Sin respuesta? Vuelve.",
      body: "Haz una pregunta, archívala, y si en unos días nadie contesta, Terno te la recuerda, con un seguimiento a un clic.",
      points: [],
    },
    people: {
      title: "Lo pendiente con cada persona.",
      body: "Personas pone primero a quienes tienen algo pendiente contigo: lo que te pidieron, lo que les prometiste, las conversaciones que esperan tu respuesta, las respuestas que esperas en Seguimientos. Después, los demás a quienes has escrito. Elige a alguien para ver lo pendiente entre ustedes y sus conversaciones recientes.",
      points: ["Primero lo que más lleva esperando, y cuánto lleva", "Marca cosas como Hecho o déjalas para Más tarde, con Deshacer", "Busca por nombre o dirección mientras escribes"],
    },
    digest: {
      title: "Todos los boletines, en una página.",
      body: "Los boletines de hoy reunidos en una página, una línea cada uno. Lee lo que importa y luego archívalos todos de una vez.",
      points: [],
    },
    summaries: {
      title: "Lo esencial, antes de leer.",
      body: "El correo nuevo, salvo el spam, trae un resumen breve, y una tarea por hacer cuando te pide algo. Cualquier conversación anterior, a un clic.",
      points: [],
    },
    privacy: "Terno AI se activa de forma predeterminada cuando empieza Pro, y puedes dejar cualquier cuenta fuera en Ajustes → Cuentas. Con Pro, cada función envía a Claude, OpenAI o TypeSafe AI solo los datos del correo que necesita, a través del servidor intermediario de Terno, que no guarda nada. La IA de Terno nunca envía un correo por ti.",
    seePricing: "Ver precios",
    ownKey: "Pro es IA sin claves que configurar. Sin Pro, puedes configurar tu propia clave de Claude u OpenAI, o un modelo compatible en tu ordenador; un proveedor en la nube cobra por el uso, y los resultados dependen del modelo.",
  },
  pricing: {
    title: "Úsala gratis. Desbloquea la IA con Terno Pro.",
    body: "La app de correo es gratis. Terno Pro añade la IA: un conjunto de modelos, cada uno elegido para lo que mejor hace, entre ellos los mejores de OpenAI y Anthropic. Una suscripción cubre todas tus cuentas.",
    ownKey: "Sin Pro, puedes usar tu propia clave de Claude u OpenAI, o un modelo compatible en tu ordenador, en Ajustes → IA. Un proveedor en la nube te cobra por su uso, y los resultados dependen del modelo.",
    free: {
      name: "Gratis",
      blurb: "Todas tus cuentas en una bandeja, en tu ordenador.",
      price: "US$0",
      per: "la app de correo, sin Terno AI",
      note: "para Mac y Linux",
      cta: "Descargar gratis",
      terms: "Sin cuenta de Terno · Sin tarjeta",
      use: "Gratis para correo personal y de trabajo",
      points: {
        accounts: "Cuentas ilimitadas, una sola bandeja",
        search: "Búsqueda instantánea, incluso sin conexión",
        local: "Correo guardado en tu ordenador",
        archive: "Archiva juntos los correos parecidos",
        looks: "Seis diseños y veinticuatro temas de color",
        organize: "Categorías y reglas",
        shortcuts: "Plantillas y atajos de teclado",
        agents: "Conecta tus agentes de IA (MCP)",
      },
    },
    pro: {
      name: "Pro",
      blurb: "Todo lo de Gratis, más la IA de «Lo importante».",
      save: "Ahorra un 20% al año",
      price: "US$15",
      per: "al mes",
      yearly: "o US$144 al año (US$12 al mes)",
      terms: "Se contrata en la app · Cancela cuando quieras",
      guarantee: "[Garantía de devolución de 14 días](/es/terms/#refunds)",
      cta: "Descargar y conseguir Pro",
      alsoMac: "También para Mac",
      alsoLinux: "También para Linux (.deb · .rpm)",
      alsoOthers: { mac: "También para Windows y Linux", windows: "También para Mac y Linux", linux: "También para Mac y Windows" },
      points: {
        everything: "Todo lo de Gratis",
        devices: "Dispositivos ilimitados",
        whatMatters: "«Lo importante», con un resumen de boletines opcional",
        replies: "Respuestas redactadas con IA, con tu estilo",
        followups: "Promesas y seguimientos",
        people: "Vista Personas",
        ask: "Pregunta a tu correo",
      },
    },
  },
  faq: {
    title: "Preguntas frecuentes.",
    items: [
      {
        id: "stored",
        q: "¿Dónde se guarda mi correo? ¿Terno funciona sin conexión?",
        a: "En tu ordenador. Terno sincroniza tu correo directamente desde tu proveedor a una base de datos en este ordenador; tu buzón nunca se guarda en nuestros servidores. Lo sincronizado se lee y se busca sin conexión, y lo que envías o archivas espera en una cola y se reintenta cuando vuelves a estar en línea.",
      },
      {
        id: "read",
        q: "¿Alguien en Terno puede leer mi correo? ¿Se usa para entrenar modelos de IA?",
        a: "Tu buzón se queda en tu ordenador. Con Terno Pro, el texto que necesita una función de IA pasa por nuestro servidor hacia su proveedor (Anthropic, OpenAI, o TypeSafe AI para ordenar), y no lo guardamos. Según sus condiciones de API, Anthropic y OpenAI no entrenan con él. Puedes apagar la IA en cualquier cuenta. [Política de privacidad](/es/privacy/#ai)",
      },
      {
        id: "accounts",
        q: "¿Qué cuentas de correo funcionan?",
        a: "Gmail, buzones de Outlook.com y de trabajo o centro educativo de Microsoft 365, iCloud y otros proveedores que ofrezcan IMAP y SMTP con contraseña o contraseña de aplicación, como Fastmail o Yahoo. Los buzones compartidos o delegados de Microsoft no son compatibles.",
      },
      {
        id: "switch",
        q: "¿Tengo que dejar mi app de correo actual?",
        a: "No. Puedes añadir a Terno una cuenta que ya usas, junto a tu app de siempre. Lo que hagas al archivar mensajes o gestionar carpetas y etiquetas se sincroniza con tu proveedor, así que tu móvil y tus otras apps siguen al día. Quita la cuenta cuando quieras y Terno borra su copia en este ordenador.",
      },
      {
        id: "platforms",
        q: "¿Hay versión para Windows, iPhone o Android?",
        a: "Terno funciona en Mac con chip de Apple o procesador Intel (macOS 13 o posterior) y en Linux. Windows tiene lista de espera. No hay app móvil; la app de correo de tu móvil sigue funcionando con las mismas cuentas. [Lista de espera de Windows](/es/waitlist/)",
      },
      {
        id: "free",
        q: "¿Qué es gratis y qué añade Terno Pro?",
        a: "La app de correo es gratis, para correo personal y de trabajo: todas tus cuentas en una bandeja, búsqueda, reglas, los diseños y temas, y el conector para herramientas de IA. Terno Pro te da la IA sin nada que configurar: «Lo importante», respuestas redactadas, promesas y seguimientos, Personas y Pregunta a tu correo. Una suscripción cubre todas tus cuentas y dispositivos.",
      },
      {
        id: "cancel",
        q: "¿Cómo cancelo? ¿Me devuelven el dinero?",
        a: "Te suscribes a Pro en la app y cancelas cuando quieras en Ajustes → Mi cuenta → Gestionar suscripción. Si no es para ti, escribe a support@terno.app en los 14 días siguientes al pago y te devolvemos el dinero. [Cómo funcionan los reembolsos](/es/terms/#refunds)",
      },
      {
        id: "keys",
        q: "¿Puedo usar mi propia clave de IA o un modelo local?",
        a: "Sí, sin Pro. En Ajustes → IA, añade tu propia clave de Claude u OpenAI, o elige un modelo compatible que funcione en tu ordenador. Un proveedor en la nube te cobra por su uso, y los resultados dependen del modelo.",
      },
      {
        id: "code",
        q: "¿Puedo ver el código de Terno?",
        a: "Sí. Es público en GitHub bajo la Business Source License: cualquiera puede usar Terno para correo personal y de trabajo, y venderlo, o vender servicios basados sustancialmente en él, necesita nuestro permiso. [Lee el código](https://github.com/luisiacc/terno)",
      },
      {
        id: "apple",
        q: "¿Por qué Terno no usa Apple Intelligence?",
        a: "Probamos el modelo de Apple en el dispositivo con las tareas de Terno (macOS 26, diciembre de 2026). En nuestras pruebas, cerca de la mitad de los resúmenes que escribió contenían algo que podía hacerte actuar mal, dos de cada tres borradores añadían un dato o una promesa que nunca hiciste, y acertaba la categoría del correo unas 3 veces de cada 10. «Lo importante» ni siquiera cabía en su ventana de 4.096 tokens. Un resumen equivocado es peor que ninguno, así que Terno usa los modelos que mejor lo hicieron en nuestras pruebas. Volveremos a probarlo cuando mejore.",
      },
    ],
  },
  keys: [
    { keys: ["J", "K"], label: "Siguiente, anterior" },
    { keys: ["E"], label: "Archivar" },
    { keys: ["L"], label: "Clasificar" },
    { keys: ["R"], label: "Responder" },
    { keys: ["/"], label: "Buscar" },
    { keys: ["⌘", "K"], label: "Paleta de comandos" },
    { keys: ["Z"], label: "Deshacer" },
    { keys: ["?"], label: "Todos los atajos" },
  ],
  stats: [
    { value: "Al instante", label: "búsqueda en todas tus cuentas" },
    { value: "0", label: "servidores de Terno que guardan tu correo" },
    { value: "24", label: "temas de color, en seis diseños" },
  ],
  closing: {
    title: "Recupera tu bandeja de entrada.",
    body: "La app de correo es gratis. Sin cuenta. Sin registro.",
  },
  waitlist: {
    title: "Windows está en camino.",
    body: "Déjanos tu correo y te escribiremos una vez, cuando Terno esté listo para tu equipo. Nada más.",
    email: "Correo",
    placeholder: "tu@ejemplo.com",
    submit: "Unirme a la lista",
    sending: "Uniéndote…",
    thanks: "Ya estás en la lista. Te escribiremos cuando esté listo.",
    invalid: "Ese correo no parece correcto. Revísalo e inténtalo de nuevo.",
    busy: "Demasiados intentos a la vez. Espera un minuto y vuelve a intentarlo.",
    full: "La lista está llena por ahora. Vuelve pronto.",
    error: "Algo falló de nuestro lado. Inténtalo de nuevo en un momento.",
    note: "Guardamos tu correo y tu plataforma solo para avisarte del lanzamiento, y luego los borramos.",
  },
  footer: {
    tagline: "El último cliente de correo que probarás.",
    blog: "Blog",
    privacy: "Privacidad",
    terms: "Términos",
    source: "Código",
    license: "Licencia",
    copyright: "© 2026 Luisiacc LLC",
  },
  /** los diseños de la app por su nombre, como los llaman sus Ajustes */
  designs: { lumen: "Lumen", atelier: "Atelier", macos: "macOS", luma: "Luma", graphite: "Grafito", relief: "Relieve" },
  alt: {
    hero: "La bandeja de entrada de Terno con 43 conversaciones sin leer junto a «Lo importante», que muestra solo las tres que te necesitan, cada una unida a su conversación en la bandeja",
    inbox: "La bandeja unificada de Terno: conversaciones de cuatro cuentas en una lista, con una conversación abierta al lado",
    "inbox-macos": "Terno con el diseño macOS, compacto y al estilo de Apple Mail",
    "inbox-atelier": "Terno con el diseño Atelier, títulos con serifa sobre papel",
    "inbox-lumen": "Terno con el diseño Lumen, el de la app por defecto: papel cálido y el azul de la marca",
    "inbox-luma": "Terno con el diseño Luma, entre Lumen y macOS: Inter, formas redondeadas, un acento azul",
    "inbox-graphite": "Terno con el diseño Grafito: grises neutros, líneas finas y botones de píldora",
    "inbox-relief": "Terno con el diseño Relieve, grises táctiles: píldoras en relieve, pistas hundidas y sombras suaves",
    code: "Un código de verificación en su mensaje de la lista, con un botón para copiarlo",
    search: "Resultados de búsqueda de «hopper ride»: más de 100 resultados, al instante",
    palette: "La paleta de comandos abierta, con los comandos de archivar que coinciden con lo escrito",
    snippets: "La lista de plantillas abierta sobre una respuesta, cada una con su vista previa",
    "archive-similar": "Tras archivar una promoción, Terno ofrece archivar las otras 14 del mismo remitente",
    "file-similar": "Tras clasificar un boletín en Reading, Terno ofrece clasificar los otros 84, y su correo futuro",
    shortcuts: "La hoja de atajos de teclado",
    "unified-detail": "Cuatro cuentas en la barra lateral de Terno y sus conversaciones en una lista, cada fila con su cuenta",
    "code-detail": "Un código de verificación en su mensaje de la lista, con un botón para copiarlo",
    "ai-draft": "Una respuesta a Theo escrita con IA: su mensaje con el borrador de la hoja de ruta del cuarto trimestre, que pide comentarios para el viernes, y, debajo, el redactor con el borrador que le da las gracias, dice que los comentarios estarán en el documento el jueves y pregunta si la incorporación incluye el nuevo paso de configuración, listo para enviar",
    "find-detail": "Búsqueda de «payment» en varias cuentas: resultados de más de una cuenta, cada fila con el nombre de su cuenta y las palabras encontradas resaltadas",
    "ai-account": "Ajustes → Cuentas, la IA de una cuenta, con los dos interruptores desactivados: Usar IA con esta cuenta (su nota: desactivada, su correo nunca se envía al proveedor de IA) y Mostrar en «Lo importante»",
    "storage-detail": "Ajustes → Almacenamiento: 8,0 MB usados por Terno en este Mac, con una barra de lo que ocupa cada buzón",
    "agents-detail": "Ajustes → Agentes: Permitir agentes activado, Qué pueden hacer los agentes en Solo leer, Claude Code configurado con Quitar, y Codex y Claude Desktop aún sin configurar, cada uno con Añadir",
    "search-detail": "Búsqueda de «hopper ride»: más de 100 resultados, al instante, con las palabras encontradas resaltadas",
    "triage-detail": "Tras clasificar un boletín en Reading, Terno ofrece clasificar los otros 84, y su correo futuro",
    "filed-detail": "Un boletín recién clasificado en Reading y, debajo, la oferta de Terno de clasificar los otros 84, y su correo futuro",
    "archive-detail": "Tras archivar una promoción, Terno ofrece archivar las otras 14 del mismo remitente, y su correo nuevo",
    "palette-detail": "La paleta de comandos, con los comandos de archivar que coinciden con lo escrito",
    "snippets-detail": "La lista de plantillas, cada una con su vista previa",
    "shortcuts-detail": "La hoja de atajos de teclado",
    "palette-dracula": "Terno con el tema de color Apple en modo claro y Dracula en modo oscuro",
    "palette-nord": "Terno con su propio tema de color en modo claro y Nord en modo oscuro",
    "palette-solarized": "Terno con Solarized en modo claro y Tokyo Night en modo oscuro",
    "palette-catppuccin": "Terno con el tema de color Catppuccin, Latte en modo claro y Mocha en modo oscuro",
    "palette-gruvbox": "Terno con el tema de color Gruvbox",
    "ai-reply": "Una conversación abierta en Terno, con una respuesta lista bajo el último mensaje: respuestas para elegir donde solo tú puedes decidir",
    "ai-ask": "Pregunta a tu correo respondiendo a «What did Isabella say about the payment?», con enlaces numerados a los correos de donde sale",
    "ai-what-matters": "«Lo importante» solo, sin nada abierto: arriba, cuántos asuntos se te pasaron y cuántos esperan tu respuesta, y debajo una línea por asunto, una promesa tuya que vencía ayer, peticiones con fecha límite y personas que esperan tu respuesta, con el tiempo que llevan esperando, y el resumen de boletines de hoy en una fila",
    "ai-people": "Personas: quienes tienen algo pendiente contigo, primero quien más lleva esperando, cada uno con lo pendiente y desde cuándo; al lado, la página de una persona con los dos asuntos pendientes entre vosotros y vuestras conversaciones",
    "ai-promise": "Una promesa que hiciste, bajo su conversación, «Quote: letterpress cards»: vencía ayer; dijiste que llamarías a Daniel para repasar los detalles, con botones para marcarla como hecha, posponerla o cambiar la fecha",
    "ai-followups": "Una pregunta sin respuesta, de vuelta en Seguimientos con un botón para escribir un seguimiento",
    "ai-digest": "Los boletines de hoy en una página, una línea cada uno, con un botón para archivarlos todos",
    "ai-summary": "Un resumen breve sobre una conversación, con una tarea por hacer y un botón Responder",
  },
  pages: {
    download: {
      title: "Descarga Terno en GitHub",
      body: "No pudimos obtener la versión más reciente ahora mismo. Todas las versiones de Terno, para Mac y Linux, están en GitHub.",
      releases: "Las versiones de Terno en GitHub",
    },
    linux: {
      title: "Terno para Linux",
      description: "Descarga Terno, el cliente de correo rápido, privado y pensado para el teclado, para Linux: un .deb para Debian y Ubuntu y un .rpm para Fedora y RHEL, para x86-64 y arm64.",
      lead: "Paquetes para Debian y Ubuntu (.deb) y para Fedora y RHEL (.rpm), para procesadores Intel y AMD (x86-64) y ARM (arm64).",
      deb: "Debian, Ubuntu y Mint",
      rpm: "Fedora y RHEL",
      x64: "x86-64",
      arm64: "arm64",
      x64Hint: "Procesadores Intel y AMD",
      arm64Hint: "Procesadores ARM",
      download: "Descargar",
      copy: "Copiar el comando",
      copied: "Copiado",
      install: "Abre el archivo para instalarlo con tu centro de software, o desde una terminal en la carpeta donde se descargó:",
      older: "Si esa carpeta también tiene una descarga anterior, escribe el nombre completo del archivo nuevo en lugar del `*`.",
      which: "¿No sabes qué procesador tienes? `uname -m` muestra `x86_64` para x86-64 y `aarch64` para arm64.",
      updates: "Terno aún no puede actualizarse solo en Linux. Cuando salga una versión nueva, descárgala aquí e instálala igual.",
      releases: "Todas las versiones en GitHub",
      unavailable: "No pudimos acceder a esa descarga ahora mismo. Inténtalo de nuevo en un momento o descárgala desde [todas las versiones en GitHub](https://github.com/luisiacc/terno/releases).",
    },
    waitlist: { title: "Únete a la lista de espera" },
    notFound: { title: "Esta página no existe", body: "Puede que el enlace sea antiguo o esté mal escrito.", home: "Ir a la página de inicio" },
    terms: {
      title: "Términos del servicio",
      intro: "Estos términos cubren el uso de Terno, la app de correo, sus funciones de IA, Terno Pro y este sitio web. Son breves y dicen con claridad qué puedes esperar de nosotros y qué esperamos de ti.",
      updated: "Última actualización: 7 de diciembre de 2026",
      contents: "En esta página",
      sections: [
        {
          id: "agreement",
          title: "Quiénes somos",
          body: [
            "Terno lo hace Luisiacc LLC («nosotros»). Al descargar o usar la app Terno, suscribirte a Terno Pro o usar terno.app, aceptas estos términos y nuestra [política de privacidad](/es/privacy/). Si usas Terno para una organización, también los aceptas en su nombre. Si no estás de acuerdo, no uses Terno.",
          ],
        },
        {
          id: "license",
          title: "Uso de la app",
          body: [
            "La app Terno tiene el código disponible bajo la [Business Source License 1.1](https://github.com/luisiacc/terno/blob/main/LICENSE). En resumen: cualquiera puede usarla gratis, para fines personales o profesionales, en una organización de cualquier tamaño; no te permite vender Terno, ni un producto o servicio cuyo valor provenga total o sustancialmente de ella, sin nuestro permiso. [LICENSING.md](https://github.com/luisiacc/terno/blob/main/LICENSING.md) lo explica, y lo que decide es el texto de la licencia. Estos términos se suman a esa licencia y nunca te quitan un derecho que te dé.",
            "«Terno» y su logotipo son marcas de Luisiacc LLC. Una versión modificada que solo se usa dentro de tu propia organización puede conservar el nombre y el icono; una que distribuyas u ofrezcas fuera de ella necesita los suyos. [TRADEMARKS.md](https://github.com/luisiacc/terno/blob/main/TRADEMARKS.md) explica cómo puede usarlos un fork.",
          ],
        },
        {
          id: "your-mail",
          title: "Tu correo y tus cuentas",
          body: [
            "Terno es una app en tu ordenador que se conecta a cuentas de correo que ya tienes. Tu correo sigue siendo tuyo, y eres responsable de lo que envías y de cumplir las condiciones de tus proveedores de correo (como Google, Apple o Microsoft). Terno guarda su copia de tu correo en tu ordenador, no en nuestros servidores, así que no podemos recuperar nada por ti. El correo que llegó a tu proveedor sigue en sus servidores, pero algunas cosas pueden existir solo en tu ordenador, como los borradores sin enviar, el correo pendiente de envío, tus ajustes y tus reglas. Mantén ese ordenador seguro y con copia de seguridad.",
          ],
        },
        {
          id: "ai",
          title: "Funciones de IA",
          body: [
            "Las funciones de IA de Terno (resúmenes, respuestas redactadas, «Lo importante», seguimientos, Pregunta a tu correo y otras) son opcionales. Funcionan cuando Terno tiene IA que usar: un proveedor o un modelo local que configuras en Ajustes → IA, o Terno AI, que se activa de forma predeterminada cuando empieza Terno Pro en este ordenador. Desde entonces, las que trabajan en segundo plano (como «Lo importante» y los seguimientos) leen por su cuenta el correo nuevo, y parte del correo reciente que ya tienes, allí donde esas funciones están activadas; puedes dejar cualquier cuenta fuera de la IA en Ajustes → Cuentas. Funcionan con un proveedor que eliges, con un modelo en tu ordenador o, con Pro, con IA que Terno ofrece a través de Anthropic u OpenAI. Cuando usas tu propio proveedor, se aplican sus condiciones y políticas de uso además de estas.",
            "La IA puede equivocarse. Lee lo que escribe antes de fiarte o de enviarlo. La IA de Terno nunca envía un correo por su cuenta: una respuesta redactada sigue siendo un borrador hasta que la envías. Las reglas que configuras (como el reenvío) y las herramientas de IA a las que permites enviar a través del conector de Terno actúan en tu nombre. Eres responsable del correo que se envía desde tus cuentas, lo haya escrito quien lo haya escrito.",
            "Terno es un producto independiente. No está afiliado a Anthropic, OpenAI, Google, Apple ni Microsoft, ni cuenta con su respaldo; sus nombres aparecen aquí solo para decir con qué servicios funciona Terno.",
          ],
        },
        {
          id: "acceptable-use",
          title: "Uso aceptable",
          body: [
            "Estas normas cubren todo lo que haces con Terno, y se aplican a lo que pides escribir a su IA aunque nunca lo envíes. No puedes usar Terno, sus funciones de IA, Terno Pro ni su conector para herramientas de IA para:",
          ],
          points: [
            "Generar, pedir o enviar **contenido ilegal**, o cualquier cosa pensada para ayudar a alguien a infringir la ley.",
            "Generar, pedir o enviar **contenido abusivo**: acoso, amenazas, intimidación, difamación, o contenido que promueva la violencia, el terrorismo, las autolesiones o el odio hacia las personas por quiénes son.",
            "Generar, pedir o enviar **contenido sexual, sexualmente explícito o NSFW (no apto para el trabajo)** de cualquier tipo. El contenido que sexualiza a menores nunca está permitido, y lo denunciamos donde la ley lo exige.",
            "Acosar, perseguir o intimidar a nadie.",
            "Enviar spam, phishing, estafas o correo masivo no solicitado, ni suplantar a una persona u organización para engañar a alguien.",
            "Crear o difundir malware, ni intentar entrar en cuentas, sistemas o correo que no son tuyos.",
            "Recopilar, rastrear o exponer información personal de otras personas sin contar con su autorización ni con otra base legal para hacerlo.",
            "Infringir los derechos de autor, marcas, privacidad u otros derechos de nadie.",
            "Generar contenido engañoso con intención de engañar, como reseñas falsas, documentos falsos o desinformación.",
            "Abusar de Terno Pro: compartir o revender tu acceso, saltarte sus límites, o sobrecargar o atacar el servicio que Terno usa para ofrecer la IA.",
            "Infringir las políticas de uso del proveedor de IA al que va tu petición ([Anthropic](https://www.anthropic.com/legal/aup), [OpenAI](https://openai.com/policies/usage-policies/)).",
          ],
          after: [
            "Si incumples estas normas, podemos suspender o cancelar tu suscripción Pro, sin reembolso salvo que la ley lo exija, y un proveedor de IA puede rechazar tus peticiones. Si ves que alguien usa Terno así, avísanos en [support@terno.app](mailto:support@terno.app).",
          ],
        },
        {
          id: "pro",
          title: "Terno Pro",
          body: [
            "Terno Pro es una suscripción que añade IA ofrecida por Terno, sin nada que configurar. Todas las demás funciones de Terno siguen siendo gratis, y las funciones de IA también funcionan sin Pro con la clave de tu propio proveedor o con un modelo en tu ordenador.",
            "Nuestra [política de privacidad](/es/privacy/#pro) explica qué envía la IA de Pro a través del servicio de Terno y qué guarda ese servicio.",
          ],
          points: [
            "**Precio.** Pro cuesta 15 US$ al mes, o 144 US$ al año. El precio, y cualquier impuesto que corresponda según dónde vivas, se muestra al pagar, antes de que pagues.",
            "**Pago.** Los pagos los gestiona Creem (Armitage Labs OÜ), nuestro revendedor y comerciante registrado (merchant of record), que figura como vendedor en tu recibo y se ocupa de los impuestos, las facturas y los datos de pago. Nunca vemos tu tarjeta.",
            "**Renovación.** Pro se cobra por adelantado, cada mes o cada año, según elijas al pagar. Cada periodo de facturación empieza el día en que te suscribiste, y Pro se renueva automáticamente al final de cada uno hasta que lo canceles.",
            "**Cancelación.** Cancela cuando quieras desde la app o desde el enlace de tu recibo. No se te volverá a cobrar, y Pro sigue funcionando hasta el final del periodo de facturación que pagaste.",
            "**Uso de la IA.** La IA de Pro no tiene una cantidad mensual que vigilar: úsala cuanto quieras. Para protegerla de fallos y abusos, se pausa si el uso de una cuenta en un mes va mucho más allá de lo que necesita incluso el uso diario más intenso (un mes de tu periodo de facturación: en el plan anual, cada mes del año). La app te lo dice cuando ocurre, la IA de Pro se reanuda cuando empieza el mes siguiente y, mientras tanto, puedes usar tu propio proveedor. Nunca se te cobra nada extra automáticamente.",
            "**Cambios de precio.** Si el precio cambia, te escribiremos al menos 30 días antes de que se aplique a tu suscripción, para que puedas cancelar antes.",
            "**Uso profesional.** No necesitas Pro para usar Terno en el trabajo: la app es gratis en una organización de cualquier tamaño. Pro añade Terno AI.",
          ],
        },
        {
          id: "refunds",
          title: "Reembolsos",
          body: [
            "Si Pro no es para ti, escribe a [support@terno.app](mailto:support@terno.app) en los 14 días siguientes a un pago y te devolveremos ese pago completo, salvo que hayamos cancelado tu Pro por incumplir las normas de Uso aceptable. El reembolso lo emite Creem, al mismo medio con el que pagaste. Pasados 14 días, los pagos no se reembolsan, pero puedes cancelar cuando quieras para que no se te vuelva a cobrar. Un reembolso termina Pro, y nunca borra nada de tu ordenador. Nada de esto limita un derecho a reembolso que te dé la ley de donde vives.",
          ],
        },
        {
          id: "site",
          title: "Este sitio web",
          body: [
            "Puedes usar terno.app para conocer Terno, descargarlo y unirte a la lista de espera. No intentes interrumpir el sitio, saltarte sus límites ni apuntar el correo de otra persona a la lista de espera.",
          ],
        },
        {
          id: "warranty",
          title: "Sin garantía",
          body: [
            "Terno se ofrece «tal cual» y «según disponibilidad», sin garantías de ningún tipo, expresas o implícitas, incluida la de que funcione sin errores ni interrupciones o sea adecuado para un fin concreto, en la medida en que la ley lo permita. Las funciones de IA pueden equivocarse, y los servicios de los que dependen pueden no estar disponibles.",
          ],
        },
        {
          id: "liability",
          title: "Límites de nuestra responsabilidad",
          body: [
            "En la medida en que la ley lo permita, Luisiacc LLC no responde de daños indirectos, incidentales, especiales, consecuentes o punitivos, ni de la pérdida de datos, beneficios o ingresos, derivados de tu uso de Terno. Nuestra responsabilidad total por cualquier reclamación sobre Terno se limita a la mayor de estas cantidades: lo que pagaste por Terno Pro (también a través de Creem) en los 12 meses anteriores a la reclamación, o 50 US$. En algunos lugares no se permiten estos límites, así que puede que no todos se te apliquen.",
          ],
        },
        {
          id: "ending",
          title: "Terminación",
          body: [
            "Puedes dejar de usar Terno cuando quieras borrando la app, y cancelar Pro como se explica arriba. Podemos suspender o terminar tu acceso a Pro si incumples estos términos. Las secciones que por su naturaleza deben perdurar (como Sin garantía y Límites de nuestra responsabilidad) siguen aplicándose después.",
          ],
        },
        {
          id: "changes",
          title: "Cambios",
          body: [
            "Si estos términos cambian, actualizaremos esta página y su fecha. Si un cambio afecta a una suscripción Pro, te escribiremos antes de que entre en vigor; seguir con Pro después significa que aceptas los nuevos términos.",
          ],
        },
        {
          id: "contact",
          title: "Contacto",
          body: [
            "Para ayuda, preguntas de facturación o reembolsos, escribe a Luisiacc LLC a [support@terno.app](mailto:support@terno.app). Para preguntas de privacidad, a [privacy@terno.app](mailto:privacy@terno.app).",
          ],
        },
      ],
    },
    privacy: {
      title: "Privacidad",
      intro: "Terno guarda tu correo en tu ordenador. Ningún servidor de Terno guarda tu correo, y no necesitas una cuenta de Terno salvo que te suscribas a Terno Pro. Esta página explica exactamente qué hacen con tus datos la app, Terno Pro y este sitio web.",
      updated: "Última actualización: 8 de diciembre de 2026",
      contents: "En esta página",
      sections: [
        {
          id: "who",
          title: "Quiénes somos",
          body: [
            "Terno lo hace Luisiacc LLC («nosotros»). Esta política cubre la app Terno en todos los sistemas donde funciona (Mac y Linux) y este sitio web, terno.app. El código de Terno es público en [GitHub](https://github.com/luisiacc/terno), así que puedes comprobar todo lo que sigue.",
          ],
        },
        {
          id: "on-your-computer",
          title: "Tu correo se queda en tu ordenador",
          body: [
            "Terno descarga tu correo de tus proveedores de correo y lo guarda, junto con las direcciones con las que te escribes y el índice de búsqueda, en una base de datos en tu carpeta de usuario del ordenador. Tus contraseñas, tokens de inicio de sesión y claves de IA se cifran con una clave que tu sistema guarda por ti: en el Llavero en un Mac, y en tu llavero (como GNOME Keyring o KWallet) en Linux. En un Linux sin llavero en marcha, esa clave es una incluida en la app, que los protege menos.",
            "En un Mac, si activas Fotos de Contactos en Ajustes → Apariencia, Terno lee direcciones de correo y fotos de la app Contactos, después de que macOS te lo pregunte, para mostrar la foto de cada persona junto a su correo. Solo las guarda en memoria mientras está abierta, nunca las escribe en el disco y nunca las envía a ningún sitio.",
            "Nada de esto se nos envía, salvo para Terno Pro: la dirección de una cuenta de Google u Outlook que conectes (para comprobar si tiene Pro) o con la que confirmes Pro y, con la IA de Terno Pro, el texto que necesita una función, que pasa por nuestro servidor de camino al proveedor de IA y nunca se guarda (consulta [Terno Pro](#pro)). No hay analítica ni rastreo.",
          ],
        },
        {
          id: "connections",
          title: "Con quién habla la app",
          body: ["Además de con tus proveedores de correo, Terno solo se conecta a internet para lo siguiente:"],
          points: [
            "**Tus proveedores de correo** (Gmail, iCloud, Outlook o cualquier servidor IMAP/SMTP), para descargar, enviar y organizar tu correo.",
            "**Iconos de sitios web.** Para mostrar el logo de una empresa junto a su correo, Terno pide el icono al propio sitio web de esa empresa. El sitio ve tu dirección IP y nada más. Activado por defecto; puedes desactivarlo en Ajustes → Apariencia.",
            "**Las imágenes remotas de los mensajes** solo se cargan cuando tú lo decides, para un mensaje o siempre. Entonces el servidor del remitente ve tu dirección IP, como con cualquier app de correo.",
            "**Actualizaciones.** Donde Terno puede actualizarse solo, consulta GitHub si hay una versión nueva al abrirse y cada pocas horas. No se envía nada sobre ti ni sobre tu correo. En Ajustes → Acerca de eliges si las versiones nuevas se descargan solas.",
            "**IA**, solo si configuras un proveedor o activas Terno AI con Pro. Consulta [Proveedores de IA](#ai) y [Terno Pro](#pro).",
            "**El servidor de Terno** (cloud.terno.app), para Terno Pro. Cuando la configuración inicial o Ajustes → Mi cuenta muestran Pro, Terno puede pedirle los planes y precios actuales de Pro, enviando solo tu idioma, hayas comprado algo o no; como cualquier alojamiento, el servidor ve tu dirección IP. Cuando conectas una cuenta de Google u Outlook, Terno le envía el inicio de sesión de esa cuenta tal como Google o Microsoft lo confirmaron, para que Pro empiece solo donde esa dirección lo tenga. Todo lo demás que Terno hace allí solo empieza cuando compras, restauras o confirmas Pro. Consulta [Terno Pro](#pro).",
            "**Informes de error**, solo si aceptas. Consulta [Informes de error](#errors).",
            "**Cancelar suscripciones.** Cuando pulsas Cancelar suscripción, Terno contacta con la dirección que el remitente dio para ello.",
          ],
        },
        {
          id: "google",
          title: "Datos de usuario de Google",
          body: [
            "Cuando conectas una cuenta de Google, Google te pide que permitas a Terno:",
          ],
          points: [
            "**Ver tu nombre, tu dirección de correo y tu foto de perfil**, para identificar la cuenta en Terno. Terno usa tu nombre y tu dirección, no la foto.",
            "**Leer, enviar, etiquetar y eliminar tu correo de Gmail** (el permiso `gmail.modify`), para que puedas leer, buscar, enviar, archivar, etiquetar y eliminar tu correo en Terno.",
          ],
          after: [
            "Terno usa estos datos solo para ofrecerte las funciones que ves en la app. Se guardan en tu ordenador, nunca en nuestros servidores, salvo la dirección de esta cuenta si tiene Terno Pro o confirmas Pro con ella. Con la IA de Terno Pro, las partes que necesita una función pasan por nuestro servidor de camino al proveedor de IA, y nuestro servidor no guarda ninguna. No los vendemos, no los usamos para publicidad ni para crear perfiles tuyos, ni para desarrollar, mejorar o entrenar modelos de IA, y nadie en Luisiacc LLC los lee.",
            "Terno solo pasa datos de usuario de Google a otros en estos casos, todos elegidos por ti: al proveedor de IA que configures o, cuando activas Terno AI con Pro, a los proveedores que usa (Anthropic, OpenAI y TypeSafe AI, a través de nuestro servidor; consulta [Terno Pro](#pro)), para las funciones de IA descritas [más abajo](#ai) (algunas funcionan solas una vez activada la IA, y puedes desactivar cada una o desactivar la IA para una cuenta); a nuestro servidor, cuando conectas esta cuenta, su dirección y la confirmación de Google, solo para comprobar si tiene Terno Pro (no se guarda nada de una dirección sin Pro); al servicio de correo de Cloudflare, la dirección de esta cuenta, si confirmas Terno Pro con ella, para enviarte el código; y a las herramientas de IA de tu ordenador que conectes a Terno.",
            "El uso y la transferencia a cualquier otra app, por parte de Terno, de la información recibida de las API de Google se ajustarán a la [Política de datos de usuario de los servicios de API de Google](https://developers.google.com/terms/api-services-user-data-policy), incluidos los requisitos de uso limitado.",
            "Eliminar la cuenta en Ajustes → Cuentas borra su correo y sus tokens de tu ordenador y retira el acceso de Terno en Google, para Terno en cualquier sitio donde uses esa cuenta. Si Google no lo confirma, Terno te avisa, y puedes quitar Terno tú mismo en [myaccount.google.com/permissions](https://myaccount.google.com/permissions).",
          ],
        },
        {
          id: "ai",
          title: "Proveedores de IA",
          body: [
            "La IA funciona cuando tiene un proveedor: uno que configuras en Ajustes → IA, o Terno AI, que se activa de forma predeterminada cuando empieza Terno Pro en este ordenador ([más abajo](#pro)). Desde entonces, sus funciones en segundo plano (como «Lo importante» y los seguimientos) leen por su cuenta el correo nuevo, y parte del correo reciente que ya tienes, allí donde esas funciones están activadas, en cada cuenta con «Usar IA con esta cuenta» (Ajustes → Cuentas) activado, como viene de inicio. Puedes elegir Anthropic, OpenAI, un servicio compatible con OpenAI (como OpenRouter, Groq, Together o Azure OpenAI) o un modelo que se ejecuta en tu ordenador (Ollama, LM Studio). Tu clave se guarda en tu ordenador y solo se envía a ese proveedor, con cada petición, para que sepa que la petición es tuya. Con tu propio proveedor, las peticiones van directamente de tu ordenador al proveedor, bajo sus condiciones de privacidad; nada pasa por nosotros. Con un modelo en tu ordenador, nada sale de él, salvo que añadas una clave de TypeSafe AI para clasificar en categorías (más abajo). Si eliges Anthropic u OpenAI y guardas una clave de cada uno, Terno reparte el trabajo entre ambos, así que tu correo puede llegar a los dos.",
            "Con la IA activada, algunas funciones trabajan solas a medida que llega el correo; abajo aparecen como **automáticas**. Puedes desactivar cada una en Ajustes → IA, y desactivar la IA para una cuenta con «Usar IA con esta cuenta» en Ajustes → Cuentas. El correo de esa cuenta ya no se envía nunca, aunque su nombre y su dirección pueden aparecer cuando escribes un filtro o una acción. Las funciones automáticas nunca leen el correo de Spam ni de la Papelera. Con tu propio proveedor, se detienen en el límite mensual que fijas en Ajustes → IA; con Pro, se aplica el límite propio de Terno AI que indican los [Términos](/es/terms/#pro). Nunca se envían adjuntos ni imágenes, solo nombres de archivo donde se indica.",
            "Para qué puedes usar la IA y para qué no está en los [Términos: Uso aceptable](/es/terms/#acceptable-use).",
            "Qué envía cada función:",
          ],
          points: [
            "**Resúmenes** (automáticos para el correo nuevo de tu Bandeja de entrada, o cuando pides uno): el asunto, tu nombre y tu dirección, el remitente, los nombres de los destinatarios y la fecha de cada mensaje, el texto del mensaje más reciente y fragmentos más cortos de los mensajes anteriores de la conversación.",
            "**«Lo importante»** (automático para el correo nuevo que recibes, y una revisión única de los últimos 14 días de cada cuenta, hasta 300 mensajes): el texto del mensaje sin las respuestas citadas, su asunto y su hora, los nombres del remitente y los destinatarios, y los asuntos pendientes de esa conversación.",
            "**Seguimientos** (automáticos para cada mensaje que envías, y una revisión única de los últimos 30 días de correo enviado de cada cuenta, hasta 300 mensajes): tu texto sin citas ni firma, su asunto y su hora, los nombres de tus destinatarios, los nombres de los adjuntos, el mensaje al que respondías, y las promesas y peticiones pendientes de esa conversación.",
            "**Pregunta a tu correo** (cuando preguntas): tu pregunta y tus últimas preguntas, la fecha de hoy y tu zona horaria, los nombres y direcciones de tus cuentas y los nombres de tus categorías; después, fragmentos de hasta 30 mensajes relacionados, cada uno con su remitente, su fecha y su asunto.",
            "**Acciones escritas** (cuando escribes una orden como «archiva los boletines de la semana pasada»): lo que escribiste, la fecha de hoy y tu zona horaria, los nombres y direcciones de tus cuentas, y los nombres de tus categorías y carpetas; después, para comprobar a qué correo se refiere, los nombres de remitente, los dominios y los asuntos de ese correo, nunca su texto.",
            "**Escribir con IA** (cuando pides un borrador): tu instrucción, el borrador hasta ahora, sus destinatarios y su asunto, tu firma, tus instrucciones de escritura y notas de estilo, los nombres de los adjuntos y la conversación que respondes. Con «Aprender de mi correo enviado» activado, también algunos de tus mensajes anteriores a esa persona.",
            "**Respuesta lista** (desactivada por defecto): al abrir una conversación que espera tu respuesta, su último mensaje y tu último mensaje en ella, para decidir si hace falta responder; después, lo que envía Escribir con IA.",
            "**Notas sobre tu tono** (cuando pides a Terno que estudie cómo escribes, y luego de vez en cuando): muestras de tu correo enviado sin citas ni firmas, con los destinatarios cambiados por etiquetas anónimas.",
            "**Resumen de boletines** (desactivado por defecto, una vez al día): el nombre del remitente, el asunto y el texto inicial de hasta 40 boletines sin leer de los últimos 3 días.",
            "**Ayuda para clasificar en categorías** (desactivada por defecto, automática una vez activada): para un mensaje nuevo que Terno no sabe clasificar por sí solo, el nombre y la dirección del remitente, el asunto, los primeros 600 caracteres del texto, los nombres de tus categorías y algunos ejemplos de cada una (nombre del remitente, dominio y asunto). Con Terno Pro, o si añades una clave de TypeSafe AI (JEV) en Ajustes → Categorías, esto va a TypeSafe AI.",
            "**Crear un filtro a partir de tus palabras:** lo que escribiste, la fecha de hoy, las direcciones y nombres de tus cuentas, y los nombres de tus categorías.",
          ],
        },
        {
          id: "pro",
          title: "Terno Pro",
          body: [
            "Terno Pro es la suscripción que añade Terno AI (consulta los [Términos](/es/terms/#pro)). Pro es la única parte de Terno que usa un servidor nuestro, en cloud.terno.app, que funciona en Cloudflare, y que, como cualquier alojamiento, ve la dirección IP desde la que te conectas. Ese servidor nunca guarda tu correo.",
          ],
          points: [
            "**Comprar.** Cuando empiezas un pago, nuestro servidor envía a Creem el plan que elegiste, una referencia de compra y la dirección a la que volver, y guarda un registro de la compra (esta instalación, el enlace de pago de Creem y su estado), aunque no la termines. Pagas en la página de Creem, en tu navegador. Creem (Armitage Labs OÜ), nuestro comerciante registrado, recoge tu nombre, tu dirección de correo, tu dirección de facturación y tus datos de pago según su propia política de privacidad; nunca vemos tu tarjeta. Después, Creem informa a nuestro servidor sobre tu suscripción: su identificador, tu identificador de cliente en Creem, su estado, su plan y su periodo de facturación. Guardamos el identificador, el tipo y la hora de cada uno de esos avisos, para no aplicar ninguno dos veces. Abrir el portal de facturación o cambiar de plan envía a Creem solo lo que eso necesita.",
            "**Esta instalación.** La primera vez que empiezas un pago o pides un código de Pro, nuestro servidor da a esta instalación un identificador y un secreto aleatorios. Terno guarda el secreto; el servidor guarda solo un hash de un solo sentido, y cuándo se creó. Para frenar abusos, el servidor cuenta las instalaciones nuevas por red mediante un código de un solo sentido, con clave, hecho a partir de tu dirección IP, nunca la dirección en sí, y los pagos por instalación. Las cuentas de más de un día se borran a medida que llegan otras nuevas.",
            "**Tu cuenta de Pro.** Pro se confirma con un código de 6 dígitos enviado a la dirección de una de tus cuentas de correo (Terno te dice cuál; puede ser la dirección de una cuenta de Google). Terno envía esa dirección a nuestro servidor, que envía el código con el servicio de correo de Cloudflare. Un código caduca a los 10 minutos y solo se guarda como hash de un solo sentido, con la dirección y esta instalación; las peticiones de más de un día se borran a medida que llegan otras nuevas. Cuando confirmas, nuestro servidor guarda la dirección como tu cuenta de Pro, con una sesión cifrada con hash para esta instalación que dura 90 días desde su último uso. Cerrar la sesión de Pro pide a nuestro servidor que la cierre, y este guarda constancia de que se cerró.",
            "**Pro desde una cuenta conectada.** Cuando conectas una cuenta de Google u Outlook, Terno pregunta a nuestro servidor si esa dirección tiene Pro, con el inicio de sesión que Google o Microsoft dan a Terno para ella: un token firmado por ellos con tu dirección, el id de la cuenta con ellos y, en el caso de Microsoft, su inquilino, con un valor de un solo uso que nuestro servidor creó para esta instalación. Nuestro servidor comprueba su firma, usa el token una vez y no guarda nada de él; el valor de un solo uso deja de valer a los 15 minutos y se borra en un día como mucho. Solo cuenta una dirección cuyo buzón alojan Google o Microsoft (Gmail, un dominio de Google Workspace que Google indique, Outlook.com, Hotmail, Live y MSN). Si la dirección tiene Pro, esta instalación inicia sesión en ella como con un código, y Terno AI se activa como al restaurar Pro; si no, nuestro servidor no crea ninguna cuenta ni guarda sesión ni dirección. Cerrar la sesión de Pro en este ordenador hace que no vuelva a ocurrir con esa dirección.",
            "**Comprobar Pro.** Mientras tienes la sesión de Pro abierta, Terno comprueba de vez en cuando tu suscripción con nuestro servidor y guarda en tu ordenador una prueba firmada de ella.",
            "**Terno AI.** Se activa de forma predeterminada cuando empieza Terno Pro en este ordenador, al comprar Pro o al restaurarlo; al comprar Pro, Terno lo dice antes. Puedes dejar cualquier cuenta fuera con «Usar IA con esta cuenta» en Ajustes → Cuentas. Una vez activado, Terno AI hace todas las funciones de IA, sea cual sea el proveedor que tuvieras configurado. Cada función envía a nuestro servidor lo que indica [Proveedores de IA](#ai), y el servidor lo comprueba y lo reenvía: a Anthropic (Claude) para los borradores, los borradores de Respuesta lista, las notas sobre tu tono, Pregunta a tu correo, las acciones escritas y los filtros; a OpenAI para los resúmenes, «Lo importante», los seguimientos, el resumen de boletines, la comprobación de Respuesta lista y entender lo que pides que diga un borrador; a TypeSafe AI para clasificar en categorías. Nuestro servidor no guarda lo que pasa por él ni lo escribe en un registro, y nunca lo usamos para entrenar IA: sus registros solo contienen un identificador aleatorio de la petición, el tipo de petición, su estado y cuánto tardó. Cada proveedor trata lo que recibe según sus condiciones de API; las de Anthropic y OpenAI dicen que no entrenan sus modelos con ello.",
            "**Registros de uso.** Por cada petición de IA, nuestro servidor anota qué función la hizo, el proveedor y el modelo, los tokens usados, el coste (o su estimación) y cuánto tardó, nunca lo que se envió ni la respuesta. El registro propio de cada petición se borra pasado un día, a medida que llegan otras nuevas; los totales por cuenta y por mes, y los de Terno AI en conjunto, se guardan, para aplicar el límite de Pro y para ver cuánto cuesta Terno AI.",
            "**Errores.** Si falla nuestro propio servidor, envía por su cuenta un informe a Sentry (el ajuste de informes de error de la app cubre la app, no el servidor): el tipo de error, en qué parte de nuestro código ocurrió, qué parte del servidor se pidió (como el pago), un identificador aleatorio de la petición, la hora y la versión del servidor. Nunca tu correo, tu dirección, tu cuenta ni tu instalación.",
            "**Conservación y borrado.** Terminar Pro o borrar Terno no elimina lo que guarda nuestro servidor: tu cuenta de Pro, sus instalaciones, compras, suscripción y sesiones, los avisos de Creem sobre ellas y los totales de uso. Para que los borremos, escribe a [privacy@terno.app](mailto:privacy@terno.app), y borraremos todo lo que la ley no nos obligue a conservar. Creem guarda sus propios registros de tus pagos, como le exige la ley; pregunta a Creem por ellos.",
          ],
        },
        {
          id: "agents",
          title: "Herramientas de IA en tu ordenador",
          body: [
            "En un Mac y en Linux, Terno incluye un conector (MCP) que las herramientas de IA de tu ordenador, como Claude, pueden usar para llegar a tu correo. Viene activado, solo para leer, y en Ajustes → Agentes eliges qué pueden hacer esas herramientas: solo leer, también organizar (archivar, categorizar, filtros y borradores) o también enviar, o lo desactivas. Mientras está desactivado, nada las espera. No se puede alcanzar desde la red: solo pueden usarlo los programas que se ejecutan con tu usuario en tu ordenador y tienen una clave guardada en tu carpeta de Terno, los mismos programas que podrían abrir directamente tus archivos de correo. Lo que esas herramientas hagan con tu correo depende de ellas y de su proveedor.",
          ],
        },
        {
          id: "errors",
          title: "Informes de error",
          body: [
            "Cuando algo falla, Terno pregunta antes de enviar un informe, y antes puedes ver exactamente qué contiene. En Ajustes puedes elegir Nunca, o Siempre, que envía cada informe sin preguntar, junto con los de la última semana sobre los que aún no hayas decidido. Un informe contiene el error y en qué parte del código de Terno ocurrió; los pasos justo anteriores, como códigos (por ejemplo, qué vista o diálogo estaba abierto); las versiones de la app y de lo que la ejecuta; el sistema operativo, su versión, el tipo de procesador y la memoria; tu idioma; cuántas cuentas tienes de cada tipo; cuánto tiempo llevaba Terno abierto y cuántas veces se repitió el error; un identificador aleatorio de esa ejecución de Terno; y un identificador aleatorio de tu instalación, que puedes restablecer. Algunos de estos datos se omiten cuando Terno no los conoce. Nunca contiene tu correo, direcciones, nombres ni asuntos. Los informes van a Sentry, el servicio que usamos para seguir los errores.",
            "Terno guarda sus propios registros en tu ordenador, con un tamaño limitado. No contienen tu correo ni direcciones.",
          ],
        },
        {
          id: "delete",
          title: "Borrar tus datos",
          body: [
            "Eliminar una cuenta en Ajustes → Cuentas borra su correo, sus tokens de inicio de sesión y sus imágenes del buzón de Terno. Para borrarlo todo de una vez, cierra Terno y elimina su carpeta: `~/Library/Application Support/Terno` en un Mac, `~/.config/Terno` en Linux (o `$XDG_CONFIG_HOME/Terno` si lo has definido). En un Mac, elimina también el ítem del Llavero «Terno Safe Storage»; en Linux, la entrada de Terno en tu llavero. Lo que guarda nuestro servidor para Terno Pro, y cómo pedir que lo borremos, está en [Terno Pro](#pro).",
          ],
        },
        {
          id: "site",
          title: "Este sitio web",
          body: [
            "Este sitio lo sirve Cloudflare. No tiene cookies, ni seguimiento, ni scripts o fuentes de terceros.",
            "Cuenta las descargas. Un clic en un botón de descarga suma uno a la cuenta de ese día para el archivo, como de un navegador o, si la petición dice ser un bot, de un bot. Cuando se envía un navegador a un archivo, también suma uno a tres cuentas separadas de ese archivo: el país en el que Cloudflare te sitúa, de dónde vino el clic (una página de este sitio, o un tipo de sitio como un buscador, nunca su dirección) y tu tipo de ordenador. No se guarda nada que distinga a una persona de otra: ni tu dirección IP, ni los datos de tu navegador. La app Terno en sí no cuenta nada.",
            "Aparte de esas cuentas, solo guarda lo que das a la lista de espera: tu dirección de correo, la plataforma que elegiste y cuándo te uniste. Se borra cuando te escribamos para decirte que Terno está listo para tu plataforma, o antes si lo pides. Tu dirección IP se usa un momento para frenar abusos y no se guarda, y el servidor no registra lo que envías.",
          ],
        },
        {
          id: "children",
          title: "Menores",
          body: ["Terno no está dirigido a menores de 13 años, y no recopilamos sus datos a sabiendas."],
        },
        {
          id: "changes",
          title: "Cambios",
          body: ["Si esta política cambia, actualizaremos esta página y su fecha. Los cambios importantes también aparecerán en las notas de versión de la app."],
        },
        {
          id: "contact",
          title: "Contacto",
          body: ["Para preguntas sobre privacidad, o para que borremos tu entrada de la lista de espera o tus registros de Terno Pro, escribe a Luisiacc LLC a [privacy@terno.app](mailto:privacy@terno.app)."],
        },
      ],
    },
  },
  shot: { appearance: "Apariencia de la imagen", light: "Claro", dark: "Oscuro", enlarge: "Ampliar imagen", close: "Cerrar" },
  preview: { label: "Vista previa del diseño", of: "de" },
};

/** Plan 367: lo que cambia cuando Windows sale (`WINDOWS_STORE`), como `enWindows` */
export const esWindows = (since: Date): WindowsCopy => {
  const format = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-ES", { ...o, timeZone: "UTC" }).format(since);
  const updated = `Última actualización: ${format({ dateStyle: "long" })}`;
  return {
    set: {
      "hero.note": "La app de correo es gratis · Mac (chip de Apple o Intel), Windows y Linux",
      "pricing.free.note": "para Mac, Windows y Linux",
      ...(isLater(since, POLICY_DATES.terms) && { "pages.terms.updated": updated }),
      ...(isLater(since, POLICY_DATES.privacy) && { "pages.privacy.updated": updated }),
    },
    swaps: [
      ["meta.description", "una app de correo para Mac y Linux que", "una app de correo para Mac, Windows y Linux que"],
      ["calm.phone.lead", "Terno es para Mac y Linux.", "Terno es para Mac, Windows y Linux."],
      ["calm.closing.body", "La app de correo es gratis para Mac y Linux. Terno Pro añade la IA.", "La app de correo es gratis para Mac, Windows y Linux. Terno Pro añade la IA."],
      ["faq.items.4.a", "(macOS 13 o posterior) y en Linux. Windows tiene lista de espera.", "(macOS 13 o posterior), en Windows 10 y posterior (desde Microsoft Store) y en Linux."],
      ["faq.items.4.a", " [Lista de espera de Windows](/es/waitlist/)", ""],
      ["pages.terms.sections.7.body.0", "conocer Terno, descargarlo y unirte a la lista de espera. No intentes interrumpir el sitio, saltarte sus límites ni apuntar el correo de otra persona a la lista de espera.", "conocer Terno y descargarlo. No intentes interrumpir el sitio ni saltarte sus límites."],
      ["pages.privacy.sections.0.body.0", "en todos los sistemas donde funciona (Mac y Linux)", "en todos los sistemas donde funciona (Mac, Windows y Linux)"],
      ["pages.privacy.sections.1.body.0", "en el Llavero en un Mac, y en tu llavero", "en el Llavero en un Mac, con la protección de datos de Windows para tu cuenta en Windows, y en tu llavero"],
      ["pages.privacy.sections.2.points.3", "En Ajustes → Acerca de eliges si las versiones nuevas se descargan solas.", "En Ajustes → Acerca de eliges si las versiones nuevas se descargan solas. En Windows, Microsoft Store actualiza Terno, como hace con sus otras aplicaciones."],
      ["pages.privacy.sections.6.body.0", "En un Mac y en Linux, Terno incluye un conector (MCP)", "Terno incluye un conector (MCP)"],
      ["pages.privacy.sections.8.body.0", "`~/Library/Application Support/Terno` en un Mac, `~/.config/Terno` en Linux", "`~/Library/Application Support/Terno` en un Mac, `%LOCALAPPDATA%\\Terno` en Windows, `~/.config/Terno` en Linux"],
      [
        "pages.privacy.sections.9.body.2",
        "Aparte de esas cuentas, solo guarda lo que das a la lista de espera: tu dirección de correo, la plataforma que elegiste y cuándo te uniste. Se borra cuando te escribamos para decirte que Terno está listo para tu plataforma, o antes si lo pides. Tu dirección IP se usa un momento para frenar abusos y no se guarda, y el servidor no registra lo que envías.",
        `Hasta ${format({ month: "long", year: "numeric" })} el sitio tuvo también una lista de espera, que guardaba la dirección de correo, la plataforma elegida y la fecha de alta de cada persona que se unió. Ya no admite direcciones nuevas. Cada dirección que tenemos se usa una vez, para decirle a esa persona que Terno está listo para la plataforma que eligió, y luego se borra, o antes si lo pides. Tu dirección IP se usa un momento para frenar abusos y no se guarda. El botón de descarga de Windows te lleva al instalador de Microsoft Store, en el sitio de Microsoft y bajo sus propios términos de privacidad.`,
      ],
    ],
  };
};
