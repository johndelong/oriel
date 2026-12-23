#include <jni.h>
#include <stdlib.h>
#include <speex/speex_echo.h>
#include <speex/speex_preprocess.h>

typedef struct {
    SpeexEchoState *echo;
    SpeexPreprocessState *residual;
    int frame;
} Canceller;

JNIEXPORT jlong JNICALL
Java_com_johndelong_oriel_voice_EchoCanceller_create(JNIEnv *env, jclass cls, jint frame, jint tail, jint rate) {
    Canceller *c = calloc(1, sizeof(Canceller));
    c->frame = frame;
    c->echo = speex_echo_state_init(frame, tail);
    speex_echo_ctl(c->echo, SPEEX_ECHO_SET_SAMPLING_RATE, &rate);
    // Only the residual echo suppressor: denoising or gain control would change
    // what the wake word model was trained to hear.
    c->residual = speex_preprocess_state_init(frame, rate);
    int off = 0;
    speex_preprocess_ctl(c->residual, SPEEX_PREPROCESS_SET_DENOISE, &off);
    speex_preprocess_ctl(c->residual, SPEEX_PREPROCESS_SET_AGC, &off);
    speex_preprocess_ctl(c->residual, SPEEX_PREPROCESS_SET_DEREVERB, &off);
    speex_preprocess_ctl(c->residual, SPEEX_PREPROCESS_SET_ECHO_STATE, c->echo);
    return (jlong) (intptr_t) c;
}

JNIEXPORT void JNICALL
Java_com_johndelong_oriel_voice_EchoCanceller_process(JNIEnv *env, jclass cls, jlong handle,
                                                     jshortArray mic, jshortArray speaker, jshortArray out) {
    Canceller *c = (Canceller *) (intptr_t) handle;
    jshort *m = (*env)->GetShortArrayElements(env, mic, NULL);
    jshort *s = (*env)->GetShortArrayElements(env, speaker, NULL);
    jshort *o = (*env)->GetShortArrayElements(env, out, NULL);
    speex_echo_cancellation(c->echo, m, s, o);
    speex_preprocess_run(c->residual, o);
    (*env)->ReleaseShortArrayElements(env, out, o, 0);
    (*env)->ReleaseShortArrayElements(env, speaker, s, JNI_ABORT);
    (*env)->ReleaseShortArrayElements(env, mic, m, JNI_ABORT);
}

JNIEXPORT void JNICALL
Java_com_johndelong_oriel_voice_EchoCanceller_destroy(JNIEnv *env, jclass cls, jlong handle) {
    Canceller *c = (Canceller *) (intptr_t) handle;
    speex_preprocess_state_destroy(c->residual);
    speex_echo_state_destroy(c->echo);
    free(c);
}
