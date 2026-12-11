#pragma once

#if __has_include(<ReactCodegen/TernoSqliteSpecJSI.h>)
#include <ReactCodegen/TernoSqliteSpecJSI.h>
#else
#include <TernoSqliteSpecJSI.h>
#endif

#include <exception>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>

struct sqlite3;
struct sqlite3_stmt;

namespace facebook::react {

/**
 * Plan 376 §1: SQLite for the phone's engine, by handle, synchronously on the JS thread (the contract of
 * `packages/db/src/connection.ts`). One instance per runtime; its connections never leave that thread.
 */
class TernoSqlite : public NativeTernoSqliteCxxSpec<TernoSqlite> {
 public:
  explicit TernoSqlite(std::shared_ptr<CallInvoker> jsInvoker);
  ~TernoSqlite() override;

  std::string sourceId(jsi::Runtime& rt);
  double open(jsi::Runtime& rt, std::string path, bool readonly);
  void close(jsi::Runtime& rt, double db);
  void exec(jsi::Runtime& rt, double db, std::string sql);
  bool inTransaction(jsi::Runtime& rt, double db);
  bool isOpen(jsi::Runtime& rt, double db);
  double prepare(jsi::Runtime& rt, double db, std::string sql);
  jsi::Array all(jsi::Runtime& rt, double stmt, jsi::Array params);
  jsi::Array get(jsi::Runtime& rt, double stmt, jsi::Array params);
  jsi::Object run(jsi::Runtime& rt, double stmt, jsi::Array params);
  void finalize(jsi::Runtime& rt, double stmt);
  void createFunction(jsi::Runtime& rt, double db, std::string name, double arity, bool deterministic, jsi::Function fn);
  jsi::Array cacheStatus(jsi::Runtime& rt, double db);

  /** a JS function's exception, held while SQLite unwinds its own frames; rethrown once the call returns */
  std::exception_ptr pending;
  /** set while the module goes away: the runtime may be gone, so JS functions are left to leak, never released */
  bool tearingDown = false;

 private:
  struct Statement {
    sqlite3_stmt* stmt;
    int db;
  };
  struct Connection {
    sqlite3* db;
    std::unordered_set<int> statements;
  };

  int nextHandle_ = 1;
  std::unordered_map<int, Connection> connections_;
  std::unordered_map<int, Statement> statements_;
  /** connections inside a step or exec (a JS function may call back in; closing one under itself is refused) */
  std::unordered_set<int> busyConnections_;
  std::unordered_set<int> busyStatements_;

  Connection& connection(jsi::Runtime& rt, double handle);
  Statement& statement(jsi::Runtime& rt, double handle);
  void bind(jsi::Runtime& rt, sqlite3_stmt* stmt, sqlite3* db, const jsi::Array& params);
  /** steps a bound statement; `limit` rows at most are read into `rows` (none for run) */
  void step(jsi::Runtime& rt, int handle, Statement& s, jsi::Array params, size_t limit, std::vector<jsi::Value>* rows);
  [[noreturn]] void fail(jsi::Runtime& rt, sqlite3* db, int rc);
};

} // namespace facebook::react
