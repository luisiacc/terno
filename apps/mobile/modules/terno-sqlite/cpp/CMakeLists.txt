# Plan 376: the C++ module and SQLite for Android, added by React Native's autolinking (react-native.config.js) from the
# app's CMake project, where jsi, reactnative, the codegen target and target_compile_reactnative_options are defined.
cmake_minimum_required(VERSION 3.13)

# SQLite is C, built with its own options (node:sqlite's), apart from the module's C++ flags
add_library(terno-sqlite-engine STATIC sqlite/sqlite3.c)
target_compile_definitions(terno-sqlite-engine PRIVATE
  SQLITE_ENABLE_FTS5=1
  SQLITE_ENABLE_DBSTAT_VTAB=1
  SQLITE_ENABLE_MATH_FUNCTIONS=1
  SQLITE_DQS=0
  SQLITE_DEFAULT_MEMSTATUS=0
  SQLITE_OMIT_DEPRECATED=1
  SQLITE_OMIT_LOAD_EXTENSION=1
  SQLITE_THREADSAFE=2
  SQLITE_DEFAULT_WAL_SYNCHRONOUS=1
  SQLITE_USE_ALLOCA=1
  HAVE_USLEEP=1)
target_compile_options(terno-sqlite-engine PRIVATE -O2 -w)

add_library(terno-sqlite STATIC TernoSqlite.cpp)
target_include_directories(terno-sqlite PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_reactnative_options(terno-sqlite PRIVATE)
target_link_libraries(terno-sqlite terno-sqlite-engine jsi reactnative react_codegen_TernoSqliteSpec)
