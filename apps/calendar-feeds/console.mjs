import { readFileSync, statSync, writeFileSync } from "node:fs";
import { publications } from "./publications.mjs";
import { feedServer } from "./server.mjs";

process.umask(0o077);
const [db, action, ...args] = process.argv.slice(2);
if (!db || !["serve", "publish", "revoke", "purge"].includes(action)) throw new Error("Expected a database path and feed action");
const store = publications(db);
store.purge();
function receipt(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
}
if (action === "serve") {
  const server = feedServer(store);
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
        receipt(output, { ...result, path: "/feed/" + result.id + ".ics" });
      });
    } else if (action === "revoke") store.revoke(args[0]);
  } finally { store.close(); }
}
