// Plan 328 §4: a face for every person in the written demo mailbox, so its avatars show photos like a real Mac's Contacts.
//   pnpm --filter @terno/backend-dev exec tsx ../../scripts/demo-corpus/faces.ts [--only=<email,…>] [--dry-run]
// Makes packages/mock-data/demo-corpus/faces/<lowercased email>.jpg for each person in world.json without one (--only
// remakes the ones named). The people are fictional: OpenAI's gpt-image-2 draws each from a prompt built from their world
// entry. The prompt never holds a name or an address, only the look, age and job the facts give. 256 × 256 JPEG, no metadata.
// gpt-image-1, which plan 328 named, is gone from the API; gpt-image-2 replaced it.
// The key is OPENAI_API_KEY from the repo's .env (a worktree reads the main checkout's), never printed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Person } from "../../packages/mock-data/src/demo-corpus/types.ts";
import { DEMO_CORPUS_DIR, readCorpusSources } from "../../packages/mock-data/src/demo-corpus/node.ts";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");
const FACES = join(DEMO_CORPUS_DIR, "faces");
const MODEL = "gpt-image-2";
const PRICE = 0.006; // US$ per 1024² low-quality image, for the estimate before a run
// US$ per token, for the spend reported after: text in, image out
const TEXT_IN = 5 / 1e6;
const IMAGE_OUT = 30 / 1e6;
const CEILING = 10; // US$: stop rather than run past it
const PARALLEL = 4;
const MAX_BYTES = 40 * 1024;

/**
 * How each person looks, read from their facts (age when given, origin, job): apparent gender, age band and appearance
 * the facts leave open are chosen here, so the cast is varied and stays the same on a rerun. A person missing from this
 * table is drawn from their relationship and first fact alone.
 */
const CAST: Record<string, string> = {
  "niamh-gallagher": "woman in her mid-30s from Cork, Ireland, fair freckled skin and long auburn hair; an audio producer at a podcast company",
  "daniela-cordero": "38-year-old Mexican woman living in Toronto, warm brown skin and dark wavy shoulder-length hair; a hospital project manager",
  "marc-tremblay": "French-Canadian man in his late 30s from Quebec, light brown short hair and a neat beard; a data analyst at a credit union",
  "bernadette-gallagher": "Irish woman in her late 60s from Cork, short silver hair, kind face; a retired primary school teacher",
  "mateo-cordero": "24-year-old Mexican man, dark curly hair, clean-shaven; an architecture master's student in Edinburgh",
  "tom-ashworth": "English man in his mid-30s, sandy messy hair and stubble; a sound engineer and new dad",
  "kwame-mensah": "Ghanaian-British man in his early 40s, short black hair and a trimmed beard; organises a weekly five-a-side football game",
  "callum-reid": "Scottish man in his early 30s from Dundee, red-brown hair; a secondary school maths teacher",
  "joanna-kowalczyk": "Polish-born woman about to turn 40, raised in Leeds, straight blonde hair in a low ponytail",
  "ben-hartley": "English man around 40, short dark hair greying at the temples, easy smile",
  "ifeoma-nwosu": "Nigerian-British woman in her late 30s, natural black hair tied up; an emergency medicine registrar",
  "hamish-fairweather": "71-year-old Scottish man born in Edinburgh, white hair and a white beard, reading glasses; a retired English teacher",
  "mei-lin-chou": "Taiwanese woman in her early 30s born in Taichung, black bob haircut; a data scientist",
  "sunita-varma": "British Indian woman in her mid-40s from Leicester, long dark hair; an employment solicitor",
  "gareth-pugh": "Welsh man in his mid-60s from Swansea, thinning grey hair, weathered runner's face; a retired civil servant and running club secretary",
  "bea-collins": "English woman in her late 20s, athletic, blonde hair in a ponytail; a running club coach",
  "olivia-marsh": "English woman in her early 30s, brown hair in a neat bun; a property manager at a letting agency",
  "darren-kirby": "English man in his mid-40s, shaved head; a maintenance coordinator at a letting agency",
  "peter-stavros": "68-year-old Greek Cypriot man, grey curly hair and a grey moustache; a small landlord",
  "imogen-barnes": "English woman in her late 40s living in Brighton, grey-streaked brown hair, round glasses; an architect",
  "agnieszka-nowak": "Polish woman in her mid-40s, chestnut hair; a nurse and single mother",
  "desmond-clarke": "74-year-old Jamaican-born British man, close-cropped white hair; a retired bus mechanic",
  "kerry-simmonds": "English woman aged about 25, youthful face, dark hair with a blunt fringe; a dental receptionist",
  "emma-pike": "English woman in her early 30s, light brown hair in a short bob; a veterinary receptionist",
  "harriet-lowe": "English woman in her late 30s, fit, brown hair tied back; a physiotherapist",
  "martin-hale": "English man in his late 50s, grey hair, rimless glasses; an accountant",
  "marta-silva": "Brazilian woman in her early 40s from Belo Horizonte, light brown skin and dark curly hair; a house cleaner",
  "josh-whitaker": "English man in his early 30s, light brown hair, a startup product manager",
  "aisha-rahman": "British Bangladeshi woman in her mid-30s, long dark hair; a designer",
  "oliver-grant": "English man in his mid-30s, short blond hair; a City solicitor",
  "chloe-bennett": "English woman in her mid-30s living in Bristol, short pixie-cut brown hair",
  "tariq-hussain": "British Pakistani man in his late 30s, black hair and a full beard; an electrician",
  "rita-valente": "Portuguese woman in her late 30s from Lisbon, dark wavy hair; a freelance illustrator",
  "felix-brandt": "German man in his late 30s living in Berlin, tousled brown hair, thin-rimmed glasses; a type designer",
  "nikhil-mehta": "Indian man in his mid-30s living in Brooklyn, short black hair; works in fintech",
  "hayley-brooks": "English woman in her mid-30s, red curly hair; a primary school deputy head",
  "andrei-popescu": "Romanian man in his mid-30s from Cluj, dark hair, light stubble; a software tester",
  "clara-moreau": "French woman in her mid-30s living in Paris, dark brown hair in a loose bun; works at a theatre",
  "graham-petts": "English man in his mid-60s, balding with grey hair at the sides; a small landlord",
  "lorraine-whitby": "English woman in her early 50s, shoulder-length blonde-grey hair; an insurance claims handler",
  "joana-ferreira": "Portuguese woman in her late 50s, greying dark hair; runs a guesthouse in Lisbon",
  "bec-thornton": "Australian woman in her mid-30s from Sydney, sun-kissed skin and wavy light brown hair; a UX designer at a university",
  "priya-raman": "British Indian woman in her mid-40s, sleek dark shoulder-length hair; a design director",
  "jonathan-ellery": "English man in his mid-50s, short grey hair, open-collar shirt; the founder of a design studio",
  "hollie-tran": "British Vietnamese woman in her late 20s, black hair with a fringe; a product designer",
  "marcus-adeyemi": "Black British man of Nigerian heritage in his early 30s, short twists; a senior designer",
  "freya-lindgren": "Swedish woman in her early 30s from Malmö, long straight blonde hair; a UX researcher",
  "dev-malhotra": "British Indian man in his mid-20s, short black hair, clean-shaven; a junior interaction designer",
  "zainab-bello": "Black British woman of Nigerian heritage in her early 30s, wearing a patterned headwrap; a content designer",
  "kasia-zielinska": "Polish woman in her late 20s from Gdańsk, light brown hair in a messy bun; a visual designer",
  "jae-cho": "Korean-Canadian man in his early 30s from Vancouver, black hair styled up; a product designer",
  "gabriel-santos": "Brazilian man in his late 20s from Curitiba, dark wavy hair and a short beard; a prototyper and motion designer",
  "lauren-gage": "English woman in her late 30s, straight brown hair, tidy and organised look; a design operations manager",
  "ellie-ngata": "Māori New Zealander woman in her mid-20s from Wellington, long dark hair; a junior designer",
  "rhys-morgan": "Welsh man in his early 40s from Cardiff, dark hair and a short beard; a head of engineering",
  "anil-joshi": "British Gujarati man in his early 30s, black hair, glasses; a front-end developer",
  "kate-sutherland": "Scottish woman in her early 30s from Aberdeen, pale skin and straight dark hair; a back-end engineer",
  "natasha-whyte": "Black British woman in her late 30s, braids; a studio operations manager",
  "philippa-dunn": "English woman in her early 50s, neat grey-blonde bob; a finance manager",
  "shona-mcleod": "Scottish woman in her mid-40s, light auburn hair; an HR people partner",
  "fiona-achterberg": "Dutch woman in her mid-40s from Utrecht, tall, short blonde hair; a client director",
  "sam-whitfield": "English man in his late 30s, light brown hair and a short beard; a delivery lead",
  "jake-pemberton": "English man in his late 20s, short brown hair, a bit of stubble; IT support",
  "margaret-okafor": "Black British woman in her early 50s, short natural grey-black hair; head of digital at a museum",
  "ian-ferris": "English man in his late 50s, rumpled grey hair, grey stubble, weathered face; an IT contractor",
  "arjun-sethi": "British Indian man in his early 40s, short black hair with grey at the temples; a chief product officer at a payments startup",
  "lena-hofmann": "German woman in her mid-30s in Berlin, dark blonde hair, minimalist style; a brand lead",
  "steve-barlow": "English man in his early 50s from Leeds, stocky with a round, clean-shaven face and short receding greying hair; head of e-commerce at a grocery chain",
  "chiara-russo": "Italian woman in her early 30s from Turin, dark brown long hair; a product manager",
  "dan-whelan": "Irish-British man in his mid-40s, ruddy outdoorsy face, short brown hair; runs a bike share fleet",
  "helen-ashby": "English woman in her late 50s, silver-blonde shoulder-length hair; a charity's communications director",
  "terry-nolan": "English man in his early 60s, grey hair, friendly round face; a print shop account manager",
  "ingrid-solberg": "Norwegian woman in her early 40s from Oslo, very light blonde hair; licensing manager at a type foundry",
  "jade-morris": "English woman in her early 30s, dark hair in a high ponytail; an events manager at a caterer",
  "rupert-ashdown": "English man in his early 60s, tousled grey hair, wax jacket; owns a converted barn venue in Kent",
  "callie-fraser": "English woman in her early 30s, long caramel-blonde hair; a design recruiter",
  "duncan-shaw": "English man in his late 30s, slicked-back hair, crisp shirt; a tech recruiter",
  "yasmin-farouk": "British Egyptian woman in her mid-30s, dark curly hair; a design conference organiser",
  "ernesto-villasenor": "Mexican man in his early 50s from Guadalajara, salt-and-pepper hair and moustache; owns a specialty coffee roastery",
  "mariana-gomez": "Mexican woman in her late 20s from Guadalajara, long dark hair; does social media marketing for a coffee roastery",
  "emilio-cardenas": "Mexican man in his late 40s, short dark hair, glasses; an in-house accountant",
  "sofia-mendoza": "Mexican woman in her early 40s from Oaxaca, dark hair pulled back; owns a small boutique hotel",
  "jorge-perez": "Mexican man in his mid-30s, short black hair and a goatee; a hotel operations manager",
  "renata-aguilar": "Mexican woman in her mid-20s, short curly dark hair, a small nose stud; works in hotel marketing",
  "hector-garza": "Mexican man in his late 50s from Monterrey, grey hair, clean-shaven; runs a chain of dental clinics",
  "paola-trevino": "Mexican woman in her early 30s from Monterrey, a shoulder-length bob with caramel highlights; a marketing coordinator",
  "diego-arreola": "Mexican man in his mid-30s from Querétaro, beard and tattoos on his forearms; co-founder of a craft brewery",
  "samuel-ortega": "Mexican man in his early 40s, stocky, short hair and a beard; a craft brewer",
  "fernanda-rios": "Mexican woman in her late 30s, dark straight hair; a brewery's office administrator",
  "lucia-herrera": "Mexican woman in her early 50s from Mexico City, greying hair in a bun; director of a school-garden charity",
  "ivan-castillo": "Mexican man in his late 20s from Mexico City, short dark hair; a charity project coordinator",
  "guadalupe-ibarra": "Mexican woman in her late 50s, short dyed reddish-brown hair, glasses; an accountant",
  "brenda-salas": "Mexican woman in her mid-20s, dark hair in a high ponytail, round glasses; an accounting assistant",
  "rodrigo-elizondo": "Mexican man in his early 30s from Monterrey, short dark hair, black-rimmed glasses; a web developer",
  "ximena-lara": "Mexican woman in her early 30s from Guadalajara, dark hair with bangs; a product photographer",
  "andrea-solis": "Mexican woman in her mid-30s, curly dark hair; a freelance copywriter",
  "alejandra-fuentes": "Mexican woman in her late 30s from Puebla, long black braid; runs an online ceramics shop",
  "ricardo-sandoval": "Mexican man in his late 40s, short greying hair; runs a small Montessori school",
};

/** Where and how they are photographed: the account they write to sets the register. */
const VIBES: Record<string, { clothes: string[]; places: string[] }> = {
  personal: {
    clothes: ["a knitted jumper", "a denim jacket over a T-shirt", "a casual linen shirt", "a hoodie", "a striped long-sleeve top", "a light rain jacket", "a cardigan over a plain top", "a flannel shirt"],
    places: ["a leafy London park", "a café window", "a living room at home", "a quiet terraced street", "a pub garden", "a kitchen with plants", "a canal towpath", "a garden"],
  },
  acme: {
    clothes: ["a plain crew-neck sweater", "a casual button-down shirt", "an overshirt over a T-shirt", "a rust-coloured jumper", "a merino jumper", "a blazer over a T-shirt"],
    places: ["a bright studio office", "an office with plants and white walls", "a brick-walled workspace", "a meeting room with large windows", "a café near the office"],
  },
  freelance: {
    clothes: ["a white linen shirt", "a light cotton shirt", "a casual button-down shirt", "a light sweater", "a plain T-shirt under a light jacket", "a denim shirt"],
    places: ["a sunny courtyard in Mexico", "a colourful street in Mexico", "a small office with plants", "a café terrace", "a workshop", "a plain warm-toned wall"],
  },
};

const hash = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
};

/** The prompt for one person: their look and job, dressed and placed by who they are to him. No name, no address. */
export function facePrompt(p: Person): string {
  const who = CAST[p.id] ?? `${p.lang === "es" ? "Mexican adult" : "adult"}; ${p.relationship.replace(/^clientea?:\s*/i, "")}; ${p.facts[0] ?? ""}`;
  const account = p.accounts.includes("acme") ? "acme" : p.accounts.includes("freelance") ? "freelance" : "personal";
  const vibe = VIBES[account]!;
  const h = hash(p.id);
  const clothes = vibe.clothes[h % vibe.clothes.length];
  const place = vibe.places[(h >>> 8) % vibe.places.length];
  return [
    `A photorealistic head-and-shoulders portrait photo of a fictional ${who}.`,
    `Wearing ${clothes}. Natural daylight, ${place} softly blurred in the background, shallow depth of field.`,
    "Looking at the camera with a friendly, relaxed expression, like a casual profile picture taken on a good phone. Centred, the face filling the middle of the frame.",
    "Natural skin texture, no retouching. No text, letters, logos or watermarks anywhere. Not a celebrity or any real person.",
  ].join(" ");
}

/** The key from the repo's .env: this checkout's, else the main checkout's (a worktree has none of its own). */
function apiKey(): string {
  const candidates = [join(REPO, ".env")];
  try {
    const common = execFileSync("git", ["-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
    candidates.push(join(dirname(common), ".env"));
  } catch {
    // not a git checkout: only this one's .env
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const line = readFileSync(file, "utf8").split("\n").find((l) => /^\s*OPENAI_API_KEY\s*=/.test(l));
    const value = line?.replace(/^\s*OPENAI_API_KEY\s*=\s*/, "").trim().replace(/^["']|["']$/g, "");
    if (value) return value;
  }
  throw new Error("No OPENAI_API_KEY in the repo's .env");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function generate(key: string, prompt: string): Promise<{ png: Buffer; cost: number }> {
  for (let attempt = 0; ; attempt++) {
    let retry: string;
    try {
      const res = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model: MODEL, prompt, size: "1024x1024", quality: "low", n: 1, output_format: "png" }),
        signal: AbortSignal.timeout(180_000),
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: { b64_json?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
        const b64 = json.data?.[0]?.b64_json;
        if (!b64) throw new Error("no image in the response");
        const u = json.usage;
        const cost = u?.output_tokens != null ? (u.input_tokens ?? 0) * TEXT_IN + u.output_tokens * IMAGE_OUT : PRICE;
        return { png: Buffer.from(b64, "base64"), cost };
      }
      const body = await res.text();
      // 4xx other than rate limits won't get better on a retry (a moderation refusal, a bad request)
      if (res.status !== 429 && res.status < 500) throw Object.assign(new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`), { fatal: true });
      retry = `HTTP ${res.status}`;
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal || attempt >= 4) throw e;
      retry = (e as Error).message;
    }
    if (attempt >= 4) throw new Error(`gave up after ${attempt + 1} tries: ${retry}`);
    const wait = 2_000 * 2 ** attempt + Math.random() * 1_000;
    console.warn(`  retrying in ${Math.round(wait / 1000)} s (${retry})`);
    await sleep(wait);
  }
}

/** 1024² PNG → 256² JPEG, no metadata, under the size cap (quality steps down if a busy background is too big). */
function toFace(png: Buffer, out: string, scratch: string) {
  const src = join(scratch, `${hash(out)}.png`);
  writeFileSync(src, png);
  for (const quality of [82, 78, 74, 70]) {
    execFileSync("magick", [src, "-resize", "256x256", "-strip", "-sampling-factor", "4:2:0", "-interlace", "JPEG", "-quality", String(quality), `jpeg:${out}`]);
    if (statSync(out).size < MAX_BYTES) return;
  }
  throw new Error(`${out} is still ${statSync(out).size} bytes at quality 70`);
}

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith("--only="));
  const only = onlyArg ? new Set(onlyArg.slice("--only=".length).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
  const dry = process.argv.includes("--dry-run");
  const { people } = readCorpusSources(DEMO_CORPUS_DIR).sources.world;
  if (only) {
    const unknown = [...only].filter((e) => !people.some((p) => p.email.toLowerCase() === e));
    if (unknown.length) throw new Error(`Not a person in world.json: ${unknown.join(", ")}`);
  }
  const todo = people.filter((p) => (only ? only.has(p.email.toLowerCase()) : !existsSync(join(FACES, `${p.email.toLowerCase()}.jpg`))));
  const uncast = todo.filter((p) => !CAST[p.id]).map((p) => p.id);
  if (uncast.length) console.warn(`No look in CAST for ${uncast.join(", ")}: drawn from their facts alone`);
  if (dry) {
    for (const p of todo) console.log(`${p.email.toLowerCase()}\n  ${facePrompt(p)}`);
    console.log(`${todo.length} to make, about US$${(todo.length * PRICE).toFixed(2)}`);
    return;
  }
  if (todo.length * PRICE > CEILING) throw new Error(`${todo.length} faces would cost about US$${(todo.length * PRICE).toFixed(2)}, over the US$${CEILING} ceiling`);
  mkdirSync(FACES, { recursive: true });
  const key = apiKey();
  const scratch = mkdtempSync(join(tmpdir(), "terno-faces-"));
  let made = 0;
  let spent = 0;
  const failed: string[] = [];
  const queue = [...todo];
  try {
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let p = queue.shift(); p; p = queue.shift()) {
          const email = p.email.toLowerCase();
          try {
            const { png, cost } = await generate(key, facePrompt(p));
            spent += cost;
            toFace(png, join(FACES, `${email}.jpg`), scratch);
            made++;
            console.log(`  ${email}`);
          } catch (e) {
            failed.push(email);
            console.error(`  ${email}: ${(e as Error).message}`);
          }
        }
      }),
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const skipped = only ? 0 : people.length - todo.length;
  console.log(`faces: ${made} made, ${skipped} already there, ${failed.length} failed${failed.length ? ` (${failed.join(", ")})` : ""}; about US$${spent.toFixed(2)} spent`);
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
