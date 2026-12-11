#include "TernoSqlite.h"

#include "sqlite/sqlite3.h"

#include <react/bridging/CallbackWrapper.h>

#include <cmath>
#include <cstring>
#include <vector>

namespace facebook::react {

namespace {

// Number.MAX_SAFE_INTEGER: integers beyond it come back as BigInt (sqlite-wasm's rule), so none is ever rounded.
constexpr int64_t kSafe = 9007199254740991LL;

class Bytes : public jsi::MutableBuffer {
 public:
  explicit Bytes(const void* data, size_t size) : bytes_(static_cast<const uint8_t*>(data), static_cast<const uint8_t*>(data) + size) {}
  size_t size() const override { return bytes_.size(); }
  uint8_t* data() override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

jsi::Value integer(jsi::Runtime& rt, int64_t v) {
  if (v >= -kSafe && v <= kSafe) return jsi::Value(static_cast<double>(v));
  return jsi::BigInt::fromInt64(rt, v);
}

jsi::Value blob(jsi::Runtime& rt, const void* data, int size) {
  jsi::ArrayBuffer buffer(rt, std::make_shared<Bytes>(data, size > 0 ? static_cast<size_t>(size) : 0));
  return jsi::Uint8Array(rt, buffer, 0, buffer.size(rt));
}

/**
 * A Uint8Array's bytes, read through the engine's own view (never fields JS could fake), checked against its buffer.
 * False for anything else. The view is held by the caller's `jsi::Value` while SQLite copies (SQLITE_TRANSIENT).
 */
bool viewBytes(jsi::Runtime& rt, const jsi::Object& o, const uint8_t*& data, size_t& size) {
  if (!o.isUint8Array(rt)) return false;
  jsi::Uint8Array view = o.getUint8Array(rt);
  jsi::ArrayBuffer buffer = view.buffer(rt);
  size_t capacity = buffer.size(rt);
  size_t offset = view.byteOffset(rt);
  size = view.byteLength(rt);
  if (offset > capacity || size > capacity - offset) return false;
  data = size ? buffer.data(rt) + offset : nullptr;
  return true;
}

jsi::Value fromSqlite(jsi::Runtime& rt, sqlite3_value* v) {
  switch (sqlite3_value_type(v)) {
    case SQLITE_INTEGER:
      return integer(rt, sqlite3_value_int64(v));
    case SQLITE_FLOAT:
      return jsi::Value(sqlite3_value_double(v));
    case SQLITE_TEXT:
      return jsi::String::createFromUtf8(rt, sqlite3_value_text(v), static_cast<size_t>(sqlite3_value_bytes(v)));
    case SQLITE_BLOB:
      return blob(rt, sqlite3_value_blob(v), sqlite3_value_bytes(v));
    default:
      return jsi::Value::null();
  }
}

jsi::Value column(jsi::Runtime& rt, sqlite3_stmt* stmt, int i) {
  switch (sqlite3_column_type(stmt, i)) {
    case SQLITE_INTEGER:
      return integer(rt, sqlite3_column_int64(stmt, i));
    case SQLITE_FLOAT:
      return jsi::Value(sqlite3_column_double(stmt, i));
    case SQLITE_TEXT: {
      const unsigned char* text = sqlite3_column_text(stmt, i);
      return jsi::String::createFromUtf8(rt, text, static_cast<size_t>(sqlite3_column_bytes(stmt, i)));
    }
    case SQLITE_BLOB: {
      const void* data = sqlite3_column_blob(stmt, i);
      return blob(rt, data, sqlite3_column_bytes(stmt, i));
    }
    default:
      return jsi::Value::null();
  }
}

/**
 * A JS function SQLite calls from inside a step. The function itself lives in the runtime's long-lived collection
 * (React Native's CallbackWrapper), which the runtime empties as it goes: SQLite holds it weakly, so a connection that
 * outlives the runtime neither leaks it nor releases it on a dead runtime.
 */
struct JsFunction {
  TernoSqlite* owner;
  std::weak_ptr<CallbackWrapper> fn;
};

void callJs(sqlite3_context* ctx, int argc, sqlite3_value** argv) {
  auto* f = static_cast<JsFunction*>(sqlite3_user_data(ctx));
  // an earlier call in this statement threw: SQLite stops at the error, but never call JS again under it
  if (f->owner->pending) {
    sqlite3_result_error(ctx, "a JavaScript function failed", -1);
    return;
  }
  auto wrapper = f->fn.lock();
  if (!wrapper) {
    sqlite3_result_error(ctx, "the JavaScript runtime that registered this function is gone", -1);
    return;
  }
  jsi::Runtime& rt = wrapper->runtime();
  try {
    jsi::Array args(rt, static_cast<size_t>(argc));
    for (int i = 0; i < argc; i++) args.setValueAtIndex(rt, static_cast<size_t>(i), fromSqlite(rt, argv[i]));
    jsi::Value r = wrapper->callback().call(rt, args);
    if (r.isNull() || r.isUndefined()) {
      sqlite3_result_null(ctx);
    } else if (r.isBool()) {
      sqlite3_result_int(ctx, r.getBool() ? 1 : 0);
    } else if (r.isNumber()) {
      double d = r.getNumber();
      if (std::trunc(d) == d && d >= -static_cast<double>(kSafe) && d <= static_cast<double>(kSafe)) {
        sqlite3_result_int64(ctx, static_cast<int64_t>(d));
      } else {
        sqlite3_result_double(ctx, d);
      }
    } else if (r.isBigInt()) {
      jsi::BigInt b = r.getBigInt(rt);
      if (!b.isInt64(rt)) throw jsi::JSError(rt, "a BigInt returned to SQLite is out of the 64-bit range");
      sqlite3_result_int64(ctx, b.asInt64(rt));
    } else if (r.isString()) {
      std::string s = r.getString(rt).utf8(rt);
      sqlite3_result_text64(ctx, s.data(), s.size(), SQLITE_TRANSIENT, SQLITE_UTF8);
    } else {
      const uint8_t* data = nullptr;
      size_t size = 0;
      if (!r.isObject() || !viewBytes(rt, r.getObject(rt), data, size)) {
        throw jsi::JSError(rt, "a function returned a value SQLite cannot store (null, number, bigint, string or Uint8Array)");
      }
      // a zero-length blob, not NULL (an empty view may have no data pointer, which SQLite reads as NULL)
      if (size == 0) {
        sqlite3_result_zeroblob(ctx, 0);
      } else {
        sqlite3_result_blob64(ctx, data, size, SQLITE_TRANSIENT);
      }
    }
  } catch (...) {
    // never let an exception unwind through SQLite's C frames: hold it, fail the step, rethrow after it returns
    f->owner->pending = std::current_exception();
    sqlite3_result_error(ctx, "a JavaScript function failed", -1);
  }
}

void destroyJs(void* p) {
  auto* f = static_cast<JsFunction*>(p);
  // on the JS thread (close, a replaced registration): release it now. While the module goes away (any thread, the
  // runtime perhaps gone), leave it to the runtime's collection, which releases it with the runtime.
  if (!f->owner->tearingDown) {
    if (auto wrapper = f->fn.lock()) wrapper->destroy();
  }
  delete f;
}

} // namespace

TernoSqlite::TernoSqlite(std::shared_ptr<CallInvoker> jsInvoker) : NativeTernoSqliteCxxSpec(std::move(jsInvoker)) {}

TernoSqlite::~TernoSqlite() {
  tearingDown = true;
  for (auto& [handle, s] : statements_) sqlite3_finalize(s.stmt);
  for (auto& [handle, c] : connections_) sqlite3_close_v2(c.db);
}

void TernoSqlite::fail(jsi::Runtime& rt, sqlite3* db, int rc) {
  if (pending) {
    std::exception_ptr e = pending;
    pending = nullptr;
    std::rethrow_exception(e);
  }
  int code = db ? sqlite3_extended_errcode(db) : rc;
  if (code == SQLITE_OK) code = rc;
  std::string message = db ? sqlite3_errmsg(db) : sqlite3_errstr(rc);
  // node:sqlite's fields, which the store reads (open-errors.ts)
  jsi::JSError error(rt, message);
  jsi::Object o = error.value().asObject(rt);
  o.setProperty(rt, "code", "ERR_SQLITE_ERROR");
  o.setProperty(rt, "errcode", code);
  o.setProperty(rt, "errstr", sqlite3_errstr(code));
  throw error;
}

TernoSqlite::Connection& TernoSqlite::connection(jsi::Runtime& rt, double handle) {
  auto it = connections_.find(static_cast<int>(handle));
  if (it == connections_.end()) throw jsi::JSError(rt, "database is not open");
  return it->second;
}

TernoSqlite::Statement& TernoSqlite::statement(jsi::Runtime& rt, double handle) {
  auto it = statements_.find(static_cast<int>(handle));
  if (it == statements_.end()) throw jsi::JSError(rt, "statement used after finalize()");
  return it->second;
}

std::string TernoSqlite::sourceId(jsi::Runtime&) {
  return sqlite3_sourceid();
}

double TernoSqlite::open(jsi::Runtime& rt, std::string path, bool readonly) {
  sqlite3* db = nullptr;
  int flags = readonly ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
  int rc = sqlite3_open_v2(path.c_str(), &db, flags, nullptr);
  if (rc != SQLITE_OK) {
    // the error is read before the handle goes; a failed open still allocates one
    try {
      fail(rt, db, rc);
    } catch (...) {
      sqlite3_close_v2(db);
      throw;
    }
  }
  // node:sqlite's defaults: foreign keys on, defensive (no writable_schema), double-quoted strings off (SQLITE_DQS=0)
  sqlite3_db_config(db, SQLITE_DBCONFIG_ENABLE_FKEY, 1, nullptr);
  sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, nullptr);
  int handle = nextHandle_++;
  connections_.emplace(handle, Connection{db, {}});
  return handle;
}

void TernoSqlite::close(jsi::Runtime& rt, double handle) {
  auto it = connections_.find(static_cast<int>(handle));
  if (it == connections_.end()) return;
  if (busyConnections_.count(it->first)) throw jsi::JSError(rt, "cannot close a database from inside its own statement");
  for (int s : it->second.statements) {
    auto st = statements_.find(s);
    if (st == statements_.end()) continue;
    sqlite3_finalize(st->second.stmt);
    statements_.erase(st);
  }
  sqlite3* db = it->second.db;
  connections_.erase(it);
  sqlite3_close_v2(db);
}

void TernoSqlite::exec(jsi::Runtime& rt, double handle, std::string sql) {
  Connection& c = connection(rt, handle);
  sqlite3* db = c.db;
  int h = static_cast<int>(handle);
  bool outer = busyConnections_.insert(h).second;
  int rc = sqlite3_exec(db, sql.c_str(), nullptr, nullptr, nullptr);
  if (outer) busyConnections_.erase(h);
  if (rc != SQLITE_OK) fail(rt, db, rc);
}

bool TernoSqlite::inTransaction(jsi::Runtime& rt, double handle) {
  return sqlite3_get_autocommit(connection(rt, handle).db) == 0;
}

bool TernoSqlite::isOpen(jsi::Runtime&, double handle) {
  return connections_.count(static_cast<int>(handle)) > 0;
}

double TernoSqlite::prepare(jsi::Runtime& rt, double handle, std::string sql) {
  Connection& c = connection(rt, handle);
  sqlite3_stmt* stmt = nullptr;
  int rc = sqlite3_prepare_v3(c.db, sql.c_str(), static_cast<int>(sql.size()), SQLITE_PREPARE_PERSISTENT, &stmt, nullptr);
  if (rc != SQLITE_OK) fail(rt, c.db, rc);
  // node:sqlite refuses an empty statement too (whitespace or a comment): nothing to run
  if (!stmt) throw jsi::JSError(rt, "the SQL holds no statement");
  int s = nextHandle_++;
  statements_.emplace(s, Statement{stmt, static_cast<int>(handle)});
  c.statements.insert(s);
  return s;
}

void TernoSqlite::bind(jsi::Runtime& rt, sqlite3_stmt* stmt, sqlite3* db, const jsi::Array& params) {
  size_t n = params.size(rt);
  for (size_t i = 0; i < n; i++) {
    int at = static_cast<int>(i) + 1;
    jsi::Value v = params.getValueAtIndex(rt, i);
    int rc;
    if (v.isNull() || v.isUndefined()) {
      rc = sqlite3_bind_null(stmt, at);
    } else if (v.isNumber()) {
      double d = v.getNumber();
      rc = std::trunc(d) == d && d >= -static_cast<double>(kSafe) && d <= static_cast<double>(kSafe)
          ? sqlite3_bind_int64(stmt, at, static_cast<int64_t>(d))
          : sqlite3_bind_double(stmt, at, d);
    } else if (v.isBigInt()) {
      jsi::BigInt b = v.getBigInt(rt);
      if (!b.isInt64(rt)) throw jsi::JSError(rt, "a BigInt parameter is out of SQLite's 64-bit range");
      rc = sqlite3_bind_int64(stmt, at, b.asInt64(rt));
    } else if (v.isString()) {
      std::string s = v.getString(rt).utf8(rt);
      rc = sqlite3_bind_text64(stmt, at, s.data(), s.size(), SQLITE_TRANSIENT, SQLITE_UTF8);
    } else if (v.isBool()) {
      rc = sqlite3_bind_int(stmt, at, v.getBool() ? 1 : 0);
    } else {
      const uint8_t* data = nullptr;
      size_t size = 0;
      if (!v.isObject() || !viewBytes(rt, v.getObject(rt), data, size)) {
        throw jsi::JSError(rt, "a parameter SQLite cannot bind (null, number, bigint, string or Uint8Array)");
      }
      rc = size == 0 ? sqlite3_bind_zeroblob(stmt, at, 0) : sqlite3_bind_blob64(stmt, at, data, size, SQLITE_TRANSIENT);
    }
    if (rc != SQLITE_OK) fail(rt, db, rc);
  }
}

void TernoSqlite::step(jsi::Runtime& rt, int handle, Statement& s, jsi::Array params, size_t limit, std::vector<jsi::Value>* rows) {
  if (busyStatements_.count(handle)) throw jsi::JSError(rt, "a statement cannot run from inside its own step");
  sqlite3_stmt* stmt = s.stmt;
  sqlite3* db = sqlite3_db_handle(stmt);
  int dbHandle = s.db;
  // back to the start with no bindings on every way out, without masking the error that interrupted a step
  struct Reset {
    TernoSqlite* self;
    sqlite3_stmt* stmt;
    int handle, db;
    bool outer;
    ~Reset() {
      sqlite3_reset(stmt);
      sqlite3_clear_bindings(stmt);
      self->busyStatements_.erase(handle);
      if (outer) self->busyConnections_.erase(db);
    }
  };
  busyStatements_.insert(handle);
  Reset reset{this, stmt, handle, dbHandle, busyConnections_.insert(dbHandle).second};
  bind(rt, stmt, db, params);

  std::vector<jsi::PropNameID> names;
  for (;;) {
    int rc = sqlite3_step(stmt);
    if (rc == SQLITE_DONE) break;
    if (rc != SQLITE_ROW) fail(rt, db, rc);
    if (!rows) continue;
    int n = sqlite3_column_count(stmt);
    if (names.size() != static_cast<size_t>(n)) {
      names.clear();
      for (int i = 0; i < n; i++) names.push_back(jsi::PropNameID::forUtf8(rt, sqlite3_column_name(stmt, i)));
    }
    // no prototype, as node:sqlite's rows: a column named __proto__ is a column, not a setter
    jsi::Object row = jsi::Object::create(rt, jsi::Value::null());
    for (int i = 0; i < n; i++) row.setProperty(rt, names[i], column(rt, stmt, i));
    rows->push_back(std::move(row));
    if (rows->size() >= limit) break;
  }
  // a statement stopped at its first row may still fail as it ends: INSERT … RETURNING commits on reset
  int rc = sqlite3_reset(stmt);
  if (rc != SQLITE_OK) fail(rt, db, rc);
}

jsi::Array TernoSqlite::all(jsi::Runtime& rt, double handle, jsi::Array params) {
  std::vector<jsi::Value> rows;
  step(rt, static_cast<int>(handle), statement(rt, handle), std::move(params), SIZE_MAX, &rows);
  jsi::Array out(rt, rows.size());
  for (size_t i = 0; i < rows.size(); i++) out.setValueAtIndex(rt, i, std::move(rows[i]));
  return out;
}

jsi::Array TernoSqlite::get(jsi::Runtime& rt, double handle, jsi::Array params) {
  std::vector<jsi::Value> rows;
  step(rt, static_cast<int>(handle), statement(rt, handle), std::move(params), 1, &rows);
  jsi::Array out(rt, rows.size());
  if (!rows.empty()) out.setValueAtIndex(rt, 0, std::move(rows[0]));
  return out;
}

jsi::Object TernoSqlite::run(jsi::Runtime& rt, double handle, jsi::Array params) {
  Statement& s = statement(rt, handle);
  sqlite3* db = sqlite3_db_handle(s.stmt);
  step(rt, static_cast<int>(handle), s, std::move(params), 0, nullptr);
  jsi::Object out(rt);
  out.setProperty(rt, "changes", static_cast<double>(sqlite3_changes64(db)));
  out.setProperty(rt, "lastInsertRowid", static_cast<double>(sqlite3_last_insert_rowid(db)));
  return out;
}

void TernoSqlite::finalize(jsi::Runtime& rt, double handle) {
  int h = static_cast<int>(handle);
  auto it = statements_.find(h);
  if (it == statements_.end()) return;
  if (busyStatements_.count(h)) throw jsi::JSError(rt, "a statement cannot be finalized from inside its own step");
  auto c = connections_.find(it->second.db);
  if (c != connections_.end()) c->second.statements.erase(h);
  sqlite3_finalize(it->second.stmt);
  statements_.erase(it);
}

void TernoSqlite::createFunction(jsi::Runtime& rt, double handle, std::string name, double arity, bool deterministic, jsi::Function fn) {
  Connection& c = connection(rt, handle);
  auto* f = new JsFunction{this, CallbackWrapper::createWeak(std::move(fn), rt, jsInvoker_)};
  int flags = SQLITE_UTF8 | (deterministic ? SQLITE_DETERMINISTIC : 0);
  // SQLite calls destroyJs itself when registration fails
  int rc = sqlite3_create_function_v2(c.db, name.c_str(), static_cast<int>(arity), flags, f, callJs, nullptr, nullptr, destroyJs);
  if (rc != SQLITE_OK) fail(rt, c.db, rc);
}

jsi::Array TernoSqlite::cacheStatus(jsi::Runtime& rt, double handle) {
  sqlite3* db = connection(rt, handle).db;
  auto read = [db](int op) {
    int cur = 0, high = 0;
    sqlite3_db_status(db, op, &cur, &high, 0);
    return static_cast<double>(cur);
  };
  return jsi::Array::createWithElements(rt, read(SQLITE_DBSTATUS_CACHE_HIT), read(SQLITE_DBSTATUS_CACHE_MISS), read(SQLITE_DBSTATUS_CACHE_USED));
}

} // namespace facebook::react
