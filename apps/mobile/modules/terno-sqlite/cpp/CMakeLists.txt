# Plan 376: the C++ module and SQLite for Android, linked by React Native's autolinking (react-native.config.js).
cmake_minimum_required(VERSION 3.13)
set(CMAKE_VERBOSE_MAKEFILE on)

add_library(terno-sqlite STATIC TernoSqlite.cpp sqlite/sqlite3.c)
target_include_directories(terno-sqlite PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(terno-sqlite PRIVATE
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
target_compile_options(terno-sqlite PRIVATE -O2 -fexceptions -frtti)
target_link_libraries(terno-sqlite jsi react_nativemodule_core react_codegen_TernoSqliteSpec)
