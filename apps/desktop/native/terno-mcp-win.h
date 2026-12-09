/*
 * terno-mcp's transport on Windows (plan 365), included by terno-mcp.c in place of the POSIX one. Only a Windows
 * build reads this file.
 *
 * The app listens on a named pipe with a random name (\\.\pipe\terno-agent-<hex>) and writes the name to
 * <profile>\agent.pipe; the profile is %LOCALAPPDATA%\Terno (a mailbox never roams with a Windows profile) unless
 * TERNO_USER_DATA names one. TERNO_SOCKET names the announcing file itself, as it names the socket elsewhere. Pipe names are visible to every local user, so before the token goes out the bridge checks the pipe's server
 * process runs as this user: a pipe someone else created under a name Terno used before gets nothing.
 *
 * Named pipes have no half-close: when the agent's stdin ends the bridge says so in a line (END_OF_INPUT_LINE), and
 * keeps reading until every request it forwarded has its answer or the app, having answered all it accepted, closes
 * the pipe (which answers the rest as lost); then it exits.
 *
 * I/O: the pipe handle is overlapped (a read pending on a synchronous handle would hold its writes back), stdin is read
 * by a thread (an anonymous pipe can't be waited on), and the loop waits on both with WaitForMultipleObjects. Paths are
 * wide: a profile under a non-ASCII user name must work.
 */

#define WPATH_MAX 32768

static wchar_t token_wpath[WPATH_MAX];
/* the file the app announces its pipe in */
static wchar_t pipe_file_wpath[WPATH_MAX];
static HANDLE pipe_handle = INVALID_HANDLE_VALUE;
static OVERLAPPED read_ov, write_ov;
static int read_pending;
static char pipe_chunk[65536];

/* the shared code's lines and handlers, defined after this file */
static void from_agent_line(const char *line, size_t n);
static void from_app_line(const char *line, size_t n);
static void lines(buf_t *b, void (*each)(const char *, size_t), int last, size_t max);
static void connection_lost(void);
static int to_app(const char *p, size_t n);

/* the connection's stand-in descriptor for the shared code (never 0, 1 or 2, the standard streams) */
#define PIPE_FD 3
/* packages/mcp's END_OF_INPUT, as a notification line */
static const char END_OF_INPUT_LINE[] = "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/terno/endOfInput\"}";

/* ───────────────────────────── writing ───────────────────────────── */

/* one write to the pipe, waited for: the shared code's to_app writes whole lines, as write_all does on a socket */
static long pipe_write(const char *p, size_t n) {
  DWORD chunk = n > 0x40000000 ? 0x40000000 : (DWORD)n, done = 0;
  ResetEvent(write_ov.hEvent);
  if (!WriteFile(pipe_handle, p, chunk, NULL, &write_ov) && GetLastError() != ERROR_IO_PENDING) return -1;
  if (!GetOverlappedResult(pipe_handle, &write_ov, &done, TRUE)) return -1;
  return (long)done;
}

static long win_write(int fd, const char *p, size_t n) {
  if (fd == sock && sock >= 0) {
    long w = pipe_write(p, n);
    if (w < 0) errno = EPIPE;
    return w;
  }
  HANDLE h = GetStdHandle(fd == 2 ? STD_ERROR_HANDLE : STD_OUTPUT_HANDLE);
  DWORD chunk = n > 0x40000000 ? 0x40000000 : (DWORD)n, done = 0;
  if (!WriteFile(h, p, chunk, &done, NULL)) {
    errno = EPIPE;
    return -1;
  }
  return (long)done;
}

/* ───────────────────────────── paths ───────────────────────────── */

/* an environment variable, or 0 when it's unset, empty or too long */
static int env_w(const wchar_t *name, wchar_t *out, DWORD size) {
  DWORD n = GetEnvironmentVariableW(name, out, size);
  if (n == 0 || n >= size) {
    out[0] = 0;
    return 0;
  }
  return 1;
}

/* dst = a + b, or "" when it wouldn't fit */
static void join_w(wchar_t *dst, size_t size, const wchar_t *a, const wchar_t *b) {
  size_t na = wcslen(a), nb = wcslen(b);
  dst[0] = 0;
  if (na + nb + 1 > size) return;
  memcpy(dst, a, na * sizeof *a);
  memcpy(dst + na, b, (nb + 1) * sizeof *b);
}

static void resolve_paths(void) {
  static wchar_t profile[WPATH_MAX], value[WPATH_MAX];
  if (env_w(L"TERNO_USER_DATA", value, WPATH_MAX)) join_w(profile, WPATH_MAX, value, L"");
  else if (env_w(L"LOCALAPPDATA", value, WPATH_MAX)) join_w(profile, WPATH_MAX, value, L"\\Terno");
  else profile[0] = 0;
  if (env_w(L"TERNO_SOCKET", value, WPATH_MAX)) join_w(pipe_file_wpath, WPATH_MAX, value, L"");
  else if (*profile) join_w(pipe_file_wpath, WPATH_MAX, profile, L"\\agent.pipe");
  if (env_w(L"TERNO_TOKEN_FILE", value, WPATH_MAX)) join_w(token_wpath, WPATH_MAX, value, L"");
  else if (*profile) join_w(token_wpath, WPATH_MAX, profile, L"\\agent.token");
}

/* a small file's bytes, at most size - 1, NUL-terminated; -1 when it can't be read */
static long read_small(const wchar_t *path, char *out, DWORD size) {
  if (!*path) return -1;
  HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  if (h == INVALID_HANDLE_VALUE) return -1;
  DWORD got = 0;
  BOOL ok = ReadFile(h, out, size - 1, &got, NULL);
  CloseHandle(h);
  if (!ok) return -1;
  out[got] = 0;
  return (long)got;
}

/* The pipe to connect to: the name in the announcing file, which must be one Terno makes (its prefix and 32 hex digits),
   so the token never goes to another kind of path. 0 when there's none. */
static int pipe_name(wchar_t *out, size_t size) {
  char text[256];
  long n = read_small(pipe_file_wpath, text, sizeof text);
  if (n <= 0) return 0;
  while (n && (text[n - 1] == '\n' || text[n - 1] == '\r' || text[n - 1] == ' ')) text[--n] = 0;
  static const char prefix[] = "\\\\.\\pipe\\terno-agent-";
  size_t np = sizeof prefix - 1;
  if ((size_t)n != np + 32 || memcmp(text, prefix, np) != 0) return 0;
  for (size_t i = np; i < (size_t)n; i++)
    if (!((text[i] >= '0' && text[i] <= '9') || (text[i] >= 'a' && text[i] <= 'f'))) return 0;
  if ((size_t)n + 1 > size) return 0;
  for (long i = 0; i <= n; i++) out[i] = (wchar_t)(unsigned char)text[i];
  return 1;
}

/* ───────────────────────────── the server's identity ───────────────────────────── */

/* a token's user, with room for its SID */
typedef union {
  TOKEN_USER user;
  BYTE raw[512];
} token_user_t;

static int token_user(HANDLE token, token_user_t *out) {
  DWORD need = 0;
  return GetTokenInformation(token, TokenUser, out, sizeof *out, &need) != 0;
}

/* Whether the pipe's server process runs as the user this bridge runs as. */
static int server_is_ours(HANDLE pipe) {
  ULONG pid = 0;
  if (!GetNamedPipeServerProcessId(pipe, &pid) || !pid) return 0;
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!proc) return 0;
  HANDLE theirs = NULL, mine = NULL;
  token_user_t a, b;
  int same = 0;
  if (OpenProcessToken(proc, TOKEN_QUERY, &theirs) && OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mine) && token_user(theirs, &a) && token_user(mine, &b))
    same = EqualSid(a.user.User.Sid, b.user.User.Sid) != 0;
  if (theirs) CloseHandle(theirs);
  if (mine) CloseHandle(mine);
  CloseHandle(proc);
  return same;
}

/* ───────────────────────────── the connection ───────────────────────────── */

static unsigned long long now_ms(void) { return GetTickCount64(); }

/* the pending read is finished or cancelled before its buffer or handle can go */
static void settle_read(void) {
  DWORD got;
  if (!read_pending) return;
  CancelIoEx(pipe_handle, &read_ov);
  GetOverlappedResult(pipe_handle, &read_ov, &got, TRUE);
  read_pending = 0;
}

static void drop_connection(void) {
  if (pipe_handle != INVALID_HANDLE_VALUE) {
    settle_read();
    CloseHandle(pipe_handle);
  }
  pipe_handle = INVALID_HANDLE_VALUE;
  sock = -1;
  from_app.len = 0;
  replay_pending = 0;
}

/* Starts a read; 1 when one is pending or done (its event set), 0 when the pipe is gone. */
static int start_read(void) {
  ResetEvent(read_ov.hEvent);
  if (ReadFile(pipe_handle, pipe_chunk, sizeof pipe_chunk, NULL, &read_ov) || GetLastError() == ERROR_IO_PENDING) {
    read_pending = 1;
    return 1;
  }
  return 0;
}

/* The finished read's bytes: > 0, or 0 when the pipe ended or failed. */
static DWORD finish_read(void) {
  DWORD got = 0;
  read_pending = 0;
  if (!GetOverlappedResult(pipe_handle, &read_ov, &got, FALSE) && GetLastError() != ERROR_MORE_DATA) return 0;
  return got;
}

/* Connects, sends the token and waits for the app's {"ok":true}; returns 0 when connected. */
static int try_connect(void) {
  char token[512];
  wchar_t name[WPATH_MAX];
  offline_text = NOT_RUNNING_JSON;
  long r = read_small(token_wpath, token, sizeof token - 1);
  if (r <= 0) return -1;
  size_t tn = (size_t)r;
  while (tn && (token[tn - 1] == '\n' || token[tn - 1] == '\r' || token[tn - 1] == ' ' || token[tn - 1] == '\t')) tn--;
  if (!tn) return -1;
  token[tn++] = '\n';
  if (!pipe_name(name, WPATH_MAX)) return -1;

  /* identification only: the server can learn who connects, never act as this user */
  const DWORD flags = FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION;
  /* every instance busy (agents starting together): another can take a freed one first, so it's tried until the bound */
  HANDLE h;
  unsigned long long busy_until = now_ms() + 2000;
  for (;;) {
    h = CreateFileW(name, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, flags, NULL);
    if (h != INVALID_HANDLE_VALUE || GetLastError() != ERROR_PIPE_BUSY) break;
    unsigned long long now = now_ms();
    if (now >= busy_until || !WaitNamedPipeW(name, (DWORD)(busy_until - now))) break;
  }
  if (h == INVALID_HANDLE_VALUE) return -1;
  if (!server_is_ours(h)) {
    CloseHandle(h);
    return -1;
  }
  pipe_handle = h;
  sock = PIPE_FD;
  if (write_all(sock, token, tn)) {
    drop_connection();
    return -1;
  }
  /* the answer to the token, within the handshake's bound */
  unsigned long long until = now_ms() + HANDSHAKE_MS;
  for (;;) {
    char *nl = from_app.len ? memchr(from_app.data, '\n', from_app.len) : NULL;
    if (nl) {
      size_t n = (size_t)(nl - from_app.data);
      int ok = n >= 11 && memcmp(from_app.data, "{\"ok\":true}", 11) == 0;
      buf_consume(&from_app, n + 1);
      if (ok) return 0;
      offline_text = REJECTED_JSON;
      drop_connection();
      return -1;
    }
    unsigned long long now = now_ms();
    if (now >= until || !start_read() || WaitForSingleObject(read_ov.hEvent, (DWORD)(until - now)) != WAIT_OBJECT_0) {
      drop_connection();
      return -1;
    }
    DWORD got = finish_read();
    if (!got || from_app.len + got > 1024) {
      drop_connection();
      return -1;
    }
    buf_append(&from_app, pipe_chunk, got);
  }
}

/* ───────────────────────────── the agent's stdin ───────────────────────────── */

/* One chunk at a time, handed over: the thread reads, sets in_ready, and waits for in_taken before it reads again. */
static HANDLE in_ready, in_taken;
static char in_chunk[65536];
static DWORD in_n; /* 0: the agent's stdin ended */

static DWORD WINAPI stdin_reader(LPVOID unused) {
  (void)unused;
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
  for (;;) {
    DWORD got = 0;
    if (!ReadFile(in, in_chunk, sizeof in_chunk, &got, NULL)) got = 0;
    in_n = got;
    SetEvent(in_ready);
    if (!got) return 0;
    WaitForSingleObject(in_taken, INFINITE);
  }
}

/* ───────────────────────────── the loop ───────────────────────────── */

static int win_main(void) {
  resolve_paths();
  read_ov.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
  write_ov.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
  in_ready = CreateEventW(NULL, FALSE, FALSE, NULL);
  in_taken = CreateEventW(NULL, FALSE, FALSE, NULL);
  if (!read_ov.hEvent || !write_ov.hEvent || !in_ready || !in_taken) return 70;
  HANDLE reader = CreateThread(NULL, 0, stdin_reader, NULL, 0, NULL);
  if (!reader) return 70;
  CloseHandle(reader);
  int agent_open = 1;
  for (;;) {
    /* the agent is done: what's in flight is answered first (a pipe can't be half-closed) */
    if (!agent_open && (sock < 0 || pending_n == 0)) break;
    if (sock >= 0 && !read_pending && !start_read()) connection_lost();
    HANDLE waits[2];
    DWORD n = 0;
    int ia = -1, is = -1;
    if (sock >= 0) {
      is = (int)n;
      waits[n++] = read_ov.hEvent;
    }
    if (agent_open) {
      ia = (int)n;
      waits[n++] = in_ready;
    }
    if (!n) break;
    DWORD w = WaitForMultipleObjects(n, waits, FALSE, INFINITE);
    if (w == WAIT_FAILED) break;
    if (is >= 0 && w == WAIT_OBJECT_0 + (DWORD)is) {
      DWORD got = finish_read();
      if (got) {
        buf_append(&from_app, pipe_chunk, got);
        lines(&from_app, from_app_line, 0, MAX_ANSWER);
      } else {
        /* an answer cut off by the drop is no answer: its request is answered as lost (never half a line) */
        connection_lost();
      }
    } else if (ia >= 0 && w == WAIT_OBJECT_0 + (DWORD)ia) {
      if (in_n) {
        buf_append(&from_agent, in_chunk, in_n);
        lines(&from_agent, from_agent_line, 0, MAX_REQUEST);
        SetEvent(in_taken);
      } else {
        lines(&from_agent, from_agent_line, 1, MAX_REQUEST);
        agent_open = 0;
        /* the half-close a pipe can't make: the app answers what it accepted, then closes (serve.ts END_OF_INPUT), so a
           request it never answers can't hold the bridge open */
        if (sock >= 0 && to_app(END_OF_INPUT_LINE, sizeof END_OF_INPUT_LINE - 1)) connection_lost();
      }
    }
  }
  return 0;
}
