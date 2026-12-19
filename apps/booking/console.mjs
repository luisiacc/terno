import { readFileSync, statSync, writeFileSync } from "node:fs";
import { publications } from "./publications.mjs";
import { guestServer } from "./server.mjs";

process.umask(0o077);
const [db, action, ...args] = process.argv.slice(2);
if (!db || !action) throw new Error("Expected a database path and an action");
const store = publications(db);
store.purge();
function receipt(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
}
if (action === "serve") {
  const server = guestServer(store);
  server.listen(Number(args[0] || 8789), "127.0.0.1");
  server.on("close", store.close);
} else {
  try {
    if (action === "publish") {
      const [source, expires, output, prior] = args;
      if (statSync(source).size > 1200000) throw new Error("File too large");
      const input = JSON.parse(readFileSync(source, "utf8"));
      const replace = prior && JSON.parse(readFileSync(prior, "utf8"));
      store.publish(input, Date.parse(expires), replace, (result) => {
        receipt(output, { ...result, path: input.kind === "slots" ? "/#" + result.id : "/feed/" + result.id + ".ics" });
      });
    } else if (action === "requests") receipt(args[1], store.requests(args[0]));
    else if (action === "revoke") store.revoke(args[0]);
    else if (action === "confirm" || action === "decline") store.decide(args[0], args[1], Number(args[2]), action === "confirm");
    else if (action !== "purge") throw new Error("Unknown action");
  } finally { store.close(); }
}
