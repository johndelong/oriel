cmake_minimum_required(VERSION 3.22)
project(orielecho C)

add_library(orielecho SHARED
    echo_jni.c
    speexdsp/mdf.c
    speexdsp/preprocess.c
    speexdsp/fftwrap.c
    speexdsp/kiss_fft.c
    speexdsp/kiss_fftr.c
    speexdsp/filterbank.c)
target_include_directories(orielecho PRIVATE speexdsp speexdsp/include)
target_compile_definitions(orielecho PRIVATE FLOATING_POINT USE_KISS_FFT EXPORT=)
target_compile_options(orielecho PRIVATE -O2 -Wno-unused-parameter)
target_link_libraries(orielecho m log)
