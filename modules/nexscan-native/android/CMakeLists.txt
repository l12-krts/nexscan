cmake_minimum_required(VERSION 3.13)
project(nexscan CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(CORE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../cpp)

add_library(nexscan SHARED
  src/main/cpp/nexscan_jni.cpp
  ${CORE_DIR}/nexcv_image.cpp
  ${CORE_DIR}/nexcv_detect.cpp
  ${CORE_DIR}/nexcv_dewarp.cpp
  ${CORE_DIR}/nexcv_enhance.cpp
)

target_include_directories(nexscan PRIVATE ${CORE_DIR})
target_compile_options(nexscan PRIVATE -O3 -ffast-math -fvisibility=hidden)
target_link_libraries(nexscan android log jnigraphics)
target_link_options(nexscan PRIVATE "-Wl,-z,max-page-size=16384")
