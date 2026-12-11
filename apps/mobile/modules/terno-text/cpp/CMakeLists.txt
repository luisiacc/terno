# Plan 384: the C++ module for Android, added by React Native's autolinking (react-native.config.js) from the app's CMake
# project, where jsi, reactnative, fbjni, the codegen target and target_compile_reactnative_options are defined.
cmake_minimum_required(VERSION 3.13)

add_library(terno-text STATIC TernoText.cpp TextAndroid.cpp)
target_include_directories(terno-text PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_reactnative_options(terno-text PRIVATE)
target_link_libraries(terno-text jsi reactnative fbjni react_codegen_TernoTextSpec)
