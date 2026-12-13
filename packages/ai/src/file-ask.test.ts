import { describe, expect, it } from "vitest";
import { fakeFileAsk, fileAskPrompt, jevFileAskAnswer, jevFileAskRequest, type FileAskInput } from "./file-ask";
import { fakeTransport } from "./fake";
import { jevTasks } from "./jev";
import { createAi } from "./tasks";
import { AiError, promptText, type CompletionRequest, type ModelTransport, type ProviderConfig } from "./types";

/** Plan 434 (revision): which file the asker means, from their words and the files' names: text models and JEV. */

const at = (iso: string) => new Date(iso).getTime();
const input: FileAskInput = {
  text: "Could you send me the floor plan again?",
  asked: at("2026-12-13T10:00:00"),
  files: [
    { name: "Budget.xlsx", date: at("2026-12-08T09:00:00"), here: false, inText: false },
    { name: "Floor plan v2.pdf", date: at("2026-11-28T09:00:00"), here: true, inText: false },
    { name: "image001.png", date: at("2026-11-28T09:00:00"), here: true, inText: true },
  ],
};

/** A text model that answers each request with the next of `replies`. */
function scripted(...replies: string[]): ModelTransport & { seen: CompletionRequest[] } {
  const seen: CompletionRequest[] = [];
  return { seen, complete: async (req) => (seen.push(req), { text: replies[Math.min(seen.length - 1, replies.length - 1)]!, stop: "end" }) };
}
const text = (transport: ModelTransport, output: "json_schema" | "json_object" = "json_schema") =>
  createAi({ id: "openai", model: "gpt-6-luna", apiKey: "k", fetch, timeoutMs: 1000, maxRetries: 0, capabilities: { output, contextTokens: null, embeddings: false, probedAt: null } }, { transport });

describe("text models", () => {
  it("the asker's words and the numbered files, names as data, with when and where they were sent", async () => {
    const t = scripted('{"file":2}');
    expect(await text(t).pickAskedFile(input)).toEqual({ index: 1, confidence: null });
    const prompt = promptText(t.seen[0]!.messages[0]!.content);
    expect(prompt).toContain('Their email: "Could you send me the floor plan again?"');
    expect(prompt).toContain('2. "Floor plan v2.pdf", sent Saturday, November 28, 2026, in this conversation');
    expect(prompt).toContain('3. "image001.png", sent Saturday, November 28, 2026, in this conversation, a picture placed in the email\'s text');
    expect(prompt).toContain("They wrote it on: Sunday, December 13, 2026");
  });

  it("null is none", async () => {
    expect(await text(scripted('{"file":null}')).pickAskedFile(input)).toEqual({ index: null, confidence: null });
  });

  it("a number outside the list is repaired once, then refused: two requests at most, in any output mode (Codex critique 12)", async () => {
    const fixed = scripted('{"file":7}', '{"file":1}');
    expect(await text(fixed).pickAskedFile(input)).toEqual({ index: 0, confidence: null });
    for (const output of ["json_schema", "json_object"] as const) {
      const wrong = scripted('{"file":9}');
      await expect(text(wrong, output).pickAskedFile(input)).rejects.toMatchObject({ kind: "invalid_output" });
      expect(wrong.seen.length, output).toBe(2);
    }
  });

  it("the text is cut at 4,000 characters and the list at 20 files", () => {
    const many = { ...input, text: "x".repeat(5000), files: Array.from({ length: 30 }, (_, i) => ({ ...input.files[0]!, name: `f${i}.pdf` })) };
    const prompt = fileAskPrompt(many);
    expect(prompt).toContain(`"${"x".repeat(4000)}"`);
    expect(prompt).not.toContain("x".repeat(4001));
    expect(prompt).toContain('20. "f19.pdf"');
    expect(prompt).not.toContain("21.");
  });

  it("a server that refuses every output mode gave no verdict: no answer, and the rules run (Codex code review 9)", async () => {
    const seen: CompletionRequest[] = [];
    const refusing: ModelTransport = { complete: async (req) => { seen.push(req); throw new AiError("response_format is not supported", "unsupported"); } };
    const tasks = createAi({ id: "ollama", model: "m", apiKey: null, fetch, timeoutMs: 1000, maxRetries: 0, capabilities: { output: "json_schema", contextTokens: null, embeddings: false, probedAt: null } }, { transport: refusing });
    await expect(tasks.pickAskedFile(input)).rejects.toMatchObject({ kind: "unavailable" });
    expect(seen.length).toBe(2);
  });

  it("the offline model picks a file its words name, or none", async () => {
    expect(fakeFileAsk(fileAskPrompt(input))).toEqual({ file: 2 });
    expect(fakeFileAsk(fileAskPrompt({ ...input, text: "Thanks, see you Tuesday" }))).toEqual({ file: null });
    expect(await text(fakeTransport()).pickAskedFile(input)).toEqual({ index: 1, confidence: null });
  });
});

describe("JEV", () => {
  const config = (fetcher: typeof fetch): ProviderConfig => ({ id: "jev", model: "jev-latest", apiKey: "k", fetch: fetcher, timeoutMs: 1000, maxRetries: 0 });
  const respond = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body))) as typeof fetch;
  const choice = (c: string, p: unknown) => ({ model: "jev-1", answers: { file: { type: "choice", choice: c, confidence: 0.5, probabilities: { [c]: p } } } });

  it("one choice per file and none, the message alone in the state, today in the instructions", async () => {
    let init: RequestInit = {};
    const r = await jevTasks(config((async (_u: string, i: RequestInit) => ((init = i), new Response(JSON.stringify(choice("file_2", 0.93))))) as typeof fetch)).pickAskedFile(input);
    expect(r).toEqual({ index: 1, confidence: 0.93 });
    const body = JSON.parse(init.body as string);
    expect(body.state).toEqual({ message: input.text });
    expect(Object.keys(body.questions.file.criteria)).toEqual(["file_1", "file_2", "file_3", "none_of_these"]);
    expect(body.questions.file.instructions).toContain("written on Sunday, December 13, 2026");
    expect(body).toEqual(jevFileAskRequest("jev-latest", input));
  });

  it("none is none, with its probability", async () => {
    expect(await jevTasks(config(respond(choice("none_of_these", 0.8)))).pickAskedFile(input)).toEqual({ index: null, confidence: 0.8 });
  });

  it("an answer that isn't one is invalid output, never a guess (Codex critique 4)", async () => {
    for (const body of [{}, { answers: {} }, choice("file_9", 0.9), choice("made_up", 0.9), choice("file_1", 1.5), choice("file_1", "high"), choice("file_1", null)]) {
      await expect(jevTasks(config(respond(body))).pickAskedFile(input), JSON.stringify(body)).rejects.toMatchObject({ kind: "invalid_output" });
    }
    expect(jevFileAskAnswer(null, 3)).toBeNull();
  });

  it("a reply of JSON null, or a label never offered (file_01), is invalid output, not the rules' turn (Codex code review, round 2)", async () => {
    await expect(jevTasks(config(respond(null))).pickAskedFile(input)).rejects.toMatchObject({ kind: "invalid_output" });
    await expect(jevTasks(config(respond({ answers: { file: { choice: "file_01", probabilities: { file_01: 0.9 } } } }))).pickAskedFile(input)).rejects.toMatchObject({ kind: "invalid_output" });
  });
});
