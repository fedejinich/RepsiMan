/* Offline first-level capture using PCSX-ReARMed's libretro interface. */
#include "libretro.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const unsigned captures[] = {1903, 2533, 3973};
static enum retro_pixel_format format;
static unsigned frame, captured;

static bool environment(unsigned command, void *data) {
    switch (command) {
    case RETRO_ENVIRONMENT_GET_CAN_DUPE:
        *(bool *)data = true;
        return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
        format = *(enum retro_pixel_format *)data;
        return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
        *(const char **)data = ".";
        return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
        struct retro_variable *v = data;
        if (strcmp(v->key, "pcsx_rearmed_bios") != 0) return false;
        v->value = "HLE";
        return true;
    }
    default:
        return false;
    }
}

static void capture(const void *data, unsigned width, unsigned height, size_t pitch) {
    if (!data || captured >= 3 || frame < captures[captured]) return;
    char path[32];
    snprintf(path, sizeof(path), "frame-%u.ppm", frame);
    FILE *file = fopen(path, "wbx");
    if (!file) { perror(path); exit(EXIT_FAILURE); }
    fprintf(file, "P6\n%u %u\n255\n", width, height);
    for (unsigned y = 0; y < height; y++) {
        const uint8_t *row = (const uint8_t *)data + y*pitch;
        for (unsigned x = 0; x < width; x++) {
            uint8_t rgb[3];
            if (format == RETRO_PIXEL_FORMAT_XRGB8888) {
                uint32_t p = ((const uint32_t *)row)[x];
                rgb[0] = p >> 16; rgb[1] = p >> 8; rgb[2] = p;
            } else {
                uint16_t p = ((const uint16_t *)row)[x];
                bool rgb565 = format == RETRO_PIXEL_FORMAT_RGB565;
                rgb[0] = ((p >> (rgb565 ? 11 : 10)) & 31)*255/31;
                rgb[1] = rgb565 ? ((p >> 5) & 63)*255/63 : ((p >> 5) & 31)*255/31;
                rgb[2] = (p & 31)*255/31;
            }
            fwrite(rgb, 1, 3, file);
        }
    }
    if (fclose(file)) { perror(path); exit(EXIT_FAILURE); }
    captured++;
}

static void poll(void) {}
static void sample(int16_t left, int16_t right) { (void)left; (void)right; }
static size_t batch(const int16_t *samples, size_t count) { (void)samples; return count; }
static int16_t pad(unsigned port, unsigned device, unsigned index, unsigned button) {
    if (port || device != RETRO_DEVICE_JOYPAD || index || frame <= 180) return 0;
    unsigned phase = frame % 120;
    return (button == RETRO_DEVICE_ID_JOYPAD_START && phase < 5) ||
           (button == RETRO_DEVICE_ID_JOYPAD_A && phase >= 60 && phase < 65);
}

int main(int argc, char **argv) {
    if (argc != 2) { fprintf(stderr, "Usage: replay /absolute/path/game.cue\n"); return 1; }
    retro_set_environment(environment);
    retro_set_video_refresh(capture);
    retro_set_audio_sample(sample);
    retro_set_audio_sample_batch(batch);
    retro_set_input_poll(poll);
    retro_set_input_state(pad);
    retro_init();
    struct retro_game_info disc = {.path = argv[1]};
    if (!retro_load_game(&disc)) { fprintf(stderr, "Cannot open %s\n", argv[1]); return 1; }
    retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
    for (frame = 1; captured < 3 && frame <= 4100; frame++) retro_run();
    retro_unload_game();
    retro_deinit();
    return captured == 3 ? 0 : 1;
}
