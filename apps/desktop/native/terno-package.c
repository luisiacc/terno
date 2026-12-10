/*
 * terno-package: what the Microsoft Store's Terno asks Windows about its own package (plan 368).
 *
 * Node has no WinRT, and PowerShell is blocked in Windows' S mode (where the Store is the only way to install), so the
 * Store's package carries this small program; app.ts runs it with one verb and reads one line:
 *
 *   family           the package family name (GetCurrentPackageFamilyName): the bridge's alias and the AUMID
 *   startup-state    the startup task's StartupTaskState, as Windows numbers it (0 Disabled … 4 EnabledByPolicy)
 *   startup-enable   StartupTask.RequestEnableAsync, then the state it answers
 *   startup-disable  StartupTask.Disable, then the state
 *
 * It runs as a child of Terno, so inside Terno's package, which both APIs need. The task's id is fixed (the manifest's,
 * scripts/store-manifest.mjs STARTUP_TASK_ID): nothing from outside chooses what it touches. Anything that fails
 * prints nothing and exits 1; Terno then reads it as unknown. The WinRT interfaces are declared here from their
 * published metadata (Windows.ApplicationModel.StartupTask, Windows.Foundation's IAsyncInfo and IAsyncOperation),
 * since mingw's headers don't carry them; an operation is waited on through IAsyncInfo's status, and its result read
 * with IAsyncOperation's GetResults, the same slot for every result type.
 */
#define _WIN32_WINNT 0x0A00
#define WIN32_LEAN_AND_MEAN
#define COBJMACROS
#include <windows.h>
#include <appmodel.h>
#include <roapi.h>
#include <winstring.h>
#include <stdio.h>
#include <string.h>

#ifndef PACKAGE_FAMILY_NAME_MAX_LENGTH
/* the Windows SDK's appmodel.h (mingw's doesn't define it) */
#define PACKAGE_FAMILY_NAME_MAX_LENGTH 64
#endif

#define TASK_ID L"TernoAtSignIn"
#define WAIT_MS 8000

/* IAsyncInfo {00000036-0000-0000-C000-000000000046} */
static const GUID IID_AsyncInfo = {0x00000036, 0x0000, 0x0000, {0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}};
/* IStartupTaskStatics {EE5B60BD-A148-41A7-B26E-E8B88A1E62F8} */
static const GUID IID_StartupTaskStatics = {0xEE5B60BD, 0xA148, 0x41A7, {0xB2, 0x6E, 0xE8, 0xB8, 0x8A, 0x1E, 0x62, 0xF8}};

/* every WinRT interface starts with IInspectable's six slots */
#define INSPECTABLE(T)                                                     \
  HRESULT(STDMETHODCALLTYPE *QueryInterface)(T *, REFIID, void **);        \
  ULONG(STDMETHODCALLTYPE *AddRef)(T *);                                   \
  ULONG(STDMETHODCALLTYPE *Release)(T *);                                  \
  HRESULT(STDMETHODCALLTYPE *GetIids)(T *, ULONG *, IID **);               \
  HRESULT(STDMETHODCALLTYPE *GetRuntimeClassName)(T *, HSTRING *);         \
  HRESULT(STDMETHODCALLTYPE *GetTrustLevel)(T *, int *)

typedef struct Insp { const struct InspVtbl *v; } Insp;
struct InspVtbl { INSPECTABLE(Insp); };

typedef struct AsyncInfo { const struct AsyncInfoVtbl *v; } AsyncInfo;
struct AsyncInfoVtbl {
  INSPECTABLE(AsyncInfo);
  HRESULT(STDMETHODCALLTYPE *get_Id)(AsyncInfo *, UINT32 *);
  HRESULT(STDMETHODCALLTYPE *get_Status)(AsyncInfo *, int *);
  HRESULT(STDMETHODCALLTYPE *get_ErrorCode)(AsyncInfo *, HRESULT *);
  HRESULT(STDMETHODCALLTYPE *Cancel)(AsyncInfo *);
  HRESULT(STDMETHODCALLTYPE *Close)(AsyncInfo *);
};

/* IAsyncOperation<T>: put_Completed, get_Completed, GetResults(T *) */
typedef struct AsyncOp { const struct AsyncOpVtbl *v; } AsyncOp;
struct AsyncOpVtbl {
  INSPECTABLE(AsyncOp);
  HRESULT(STDMETHODCALLTYPE *put_Completed)(AsyncOp *, void *);
  HRESULT(STDMETHODCALLTYPE *get_Completed)(AsyncOp *, void **);
  HRESULT(STDMETHODCALLTYPE *GetResults)(AsyncOp *, void *);
};

typedef struct StartupTask { const struct StartupTaskVtbl *v; } StartupTask;
struct StartupTaskVtbl {
  INSPECTABLE(StartupTask);
  HRESULT(STDMETHODCALLTYPE *RequestEnableAsync)(StartupTask *, AsyncOp **);
  HRESULT(STDMETHODCALLTYPE *Disable)(StartupTask *);
  HRESULT(STDMETHODCALLTYPE *get_State)(StartupTask *, int *);
  HRESULT(STDMETHODCALLTYPE *get_TaskId)(StartupTask *, HSTRING *);
};

typedef struct StartupTaskStatics { const struct StartupTaskStaticsVtbl *v; } StartupTaskStatics;
struct StartupTaskStaticsVtbl {
  INSPECTABLE(StartupTaskStatics);
  HRESULT(STDMETHODCALLTYPE *GetForCurrentPackageAsync)(StartupTaskStatics *, AsyncOp **);
  HRESULT(STDMETHODCALLTYPE *GetAsync)(StartupTaskStatics *, HSTRING, AsyncOp **);
};

/* Waits for `op` (bounded) and reads its result into `out`; false when it didn't complete. Releases `op`. */
static BOOL finish(AsyncOp *op, void *out) {
  AsyncInfo *info = NULL;
  BOOL ok = FALSE;
  if (SUCCEEDED(op->v->QueryInterface(op, &IID_AsyncInfo, (void **)&info))) {
    int status = 0; /* AsyncStatus: 0 Started, 1 Completed, 2 Canceled, 3 Error */
    for (DWORD waited = 0; waited < WAIT_MS; waited += 10) {
      if (FAILED(info->v->get_Status(info, &status)) || status != 0) break;
      Sleep(10);
    }
    ok = status == 1 && SUCCEEDED(op->v->GetResults(op, out));
    info->v->Release(info);
  }
  op->v->Release(op);
  return ok;
}

static StartupTask *task(void) {
  static const WCHAR CLASS[] = L"Windows.ApplicationModel.StartupTask";
  HSTRING cls = NULL, id = NULL;
  StartupTaskStatics *statics = NULL;
  StartupTask *t = NULL;
  AsyncOp *op = NULL;
  if (SUCCEEDED(WindowsCreateString(CLASS, (UINT32)wcslen(CLASS), &cls)) &&
      SUCCEEDED(RoGetActivationFactory(cls, &IID_StartupTaskStatics, (void **)&statics)) &&
      SUCCEEDED(WindowsCreateString(TASK_ID, (UINT32)wcslen(TASK_ID), &id)) && SUCCEEDED(statics->v->GetAsync(statics, id, &op)))
    if (!finish(op, &t)) t = NULL;
  if (statics) statics->v->Release(statics);
  WindowsDeleteString(id);
  WindowsDeleteString(cls);
  return t;
}

static int print_state(int state) {
  if (state < 0 || state > 4) return 1;
  printf("%d\n", state);
  return 0;
}

static int family(void) {
  WCHAR name[PACKAGE_FAMILY_NAME_MAX_LENGTH + 1];
  UINT32 len = PACKAGE_FAMILY_NAME_MAX_LENGTH + 1;
  char out[PACKAGE_FAMILY_NAME_MAX_LENGTH + 1];
  if (GetCurrentPackageFamilyName(&len, name) != ERROR_SUCCESS) return 1;
  /* a family name is ASCII (letters, digits, . - _) */
  for (UINT32 i = 0; i < len && name[i]; i++) {
    if (name[i] > 0x7e) return 1;
    out[i] = (char)name[i];
    out[i + 1] = 0;
  }
  printf("%s\n", out);
  return 0;
}

static int startup(const char *verb) {
  StartupTask *t = task();
  int state = -1;
  if (!t) return 1;
  if (strcmp(verb, "startup-enable") == 0) {
    AsyncOp *op = NULL;
    if (FAILED(t->v->RequestEnableAsync(t, &op)) || !finish(op, &state)) state = -1;
  } else {
    if (strcmp(verb, "startup-disable") == 0) t->v->Disable(t);
    if (FAILED(t->v->get_State(t, &state))) state = -1;
  }
  t->v->Release(t);
  return print_state(state);
}

int main(int argc, char **argv) {
  int code = 1;
  if (argc != 2) return 2;
  if (strcmp(argv[1], "family") == 0) return family();
  if (strcmp(argv[1], "startup-state") && strcmp(argv[1], "startup-enable") && strcmp(argv[1], "startup-disable")) return 2;
  if (FAILED(RoInitialize(RO_INIT_MULTITHREADED))) return 1;
  code = startup(argv[1]);
  RoUninitialize();
  return code;
}
