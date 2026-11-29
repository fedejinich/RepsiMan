/* Frame-indexed capture for a local PCSX-ReARMed libretro core. */
#include "libretro.h"
#include <errno.h>
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static enum retro_pixel_format format;
static unsigned frame, boot_end, first_frame, last_frame, captures;
static bool trace;
static struct { unsigned first, end, button; } inputs[16];
static size_t input_count;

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
    if (trace || !data || frame < first_frame || frame > last_frame) return;
    char path[32];
    snprintf(path, sizeof(path), "frame-%06u.ppm", frame);
    FILE *file = fopen(path, "wbx");
    if (!file) { perror(path); exit(EXIT_FAILURE); }
    fprintf(file, "P6\n%u %u\n255\n", width, height);
    uint8_t *rgb = malloc((size_t)width * 3);
    if (!rgb) { perror("malloc"); exit(EXIT_FAILURE); }
    for (unsigned y = 0; y < height; y++) {
        const uint8_t *row = (const uint8_t *)data + y * pitch;
        for (unsigned x = 0; x < width; x++) {
            if (format == RETRO_PIXEL_FORMAT_XRGB8888) {
                uint32_t p = ((const uint32_t *)row)[x];
                rgb[x*3] = p >> 16; rgb[x*3+1] = p >> 8; rgb[x*3+2] = p;
            } else {
                uint16_t p = ((const uint16_t *)row)[x];
                bool rgb565 = format == RETRO_PIXEL_FORMAT_RGB565;
                rgb[x*3] = ((p >> (rgb565 ? 11 : 10)) & 31) * 255 / 31;
                rgb[x*3+1] = rgb565 ? ((p >> 5) & 63) * 255 / 63 : ((p >> 5) & 31) * 255 / 31;
                rgb[x*3+2] = (p & 31) * 255 / 31;
            }
        }
        if (fwrite(rgb, 3, width, file) != width) { perror(path); exit(EXIT_FAILURE); }
    }
    free(rgb);
    if (fclose(file)) { perror(path); exit(EXIT_FAILURE); }
    captures++;
}

static int32_t read_s32(const uint8_t *p) {
    return (int32_t)((uint32_t)p[0] | (uint32_t)p[1] << 8 |
                     (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24);
}

static void print_xyz(const uint8_t *p) {
    printf(",%" PRId32 ",%" PRId32 ",%" PRId32,
           read_s32(p), read_s32(p + 4), read_s32(p + 8));
}

static void trace_frame(void) {
    if (frame < first_frame || (frame - first_frame) % 2) return;
    const uint8_t *ram = retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM);
    if (!ram || retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM) < 0xA9008u + 3u*72u) {
        fputs("Expected PlayStation system RAM\n", stderr);
        exit(EXIT_FAILURE);
    }
    printf("%u", frame);
    print_xyz(ram + 0x9EEC0u);
    for (unsigned slot = 0; slot < 3; slot++) {
        const uint8_t *p = ram + 0xA9008u + slot*72u;
        print_xyz(p);
        printf(",%d", (int)(int16_t)(p[26] | p[27] << 8));
    }
    putchar('\n');
    captures++;
}

static void poll(void) {}
static void sample(int16_t left, int16_t right) { (void)left; (void)right; }
static size_t batch(const int16_t *samples, size_t count) { (void)samples; return count; }

static int16_t pad(unsigned port, unsigned device, unsigned index, unsigned button) {
    if (port || device != RETRO_DEVICE_JOYPAD || index) return 0;
    if (frame > 180 && frame < boot_end) {
        unsigned phase = frame % 120;
        return (button == RETRO_DEVICE_ID_JOYPAD_START && phase < 5) ||
               (button == RETRO_DEVICE_ID_JOYPAD_A && phase >= 60 && phase < 65);
    }
    for (size_t i = 0; i < input_count; i++) {
        if (inputs[i].button == button && frame >= inputs[i].first && frame < inputs[i].end) return 1;
    }
    return 0;
}

static bool number(const char *text, unsigned *out) {
    char *end;
    errno = 0;
    unsigned long parsed = strtoul(text, &end, 10);
    if (!*text || *end || errno || parsed > 100000) return false;
    *out = (unsigned)parsed;
    return true;
}

static bool parse_input(char *text) {
    char *start = strchr(text, ':');
    char *end = start ? strchr(start + 1, ':') : NULL;
    if (!end) return false;
    *start++ = *end++ = '\0';
    unsigned button;
    if (!strcmp(text, "cross")) button = RETRO_DEVICE_ID_JOYPAD_B;
    else if (!strcmp(text, "circle")) button = RETRO_DEVICE_ID_JOYPAD_A;
    else if (!strcmp(text, "left")) button = RETRO_DEVICE_ID_JOYPAD_LEFT;
    else if (!strcmp(text, "right")) button = RETRO_DEVICE_ID_JOYPAD_RIGHT;
    else return false;
    unsigned first, stop;
    if (!number(start, &first) || !number(end, &stop) || first < boot_end || stop <= first) return false;
    inputs[input_count].first = first;
    inputs[input_count].end = stop;
    inputs[input_count++].button = button;
    return true;
}

int main(int argc, char **argv) {
    if (argc > 1 && !strcmp(argv[1], "--trace")) {
        trace = true;
        argc--;
        argv++;
    }
    if (argc < 5 || (size_t)(argc - 5) > sizeof(inputs)/sizeof(inputs[0]) ||
        argv[1][0] != '/' || !number(argv[2], &boot_end) || !number(argv[3], &first_frame) ||
        !number(argv[4], &last_frame) || !first_frame || first_frame > last_frame) goto usage;
    for (int i = 5; i < argc; i++) if (!parse_input(argv[i])) goto usage;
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
    struct retro_system_av_info av;
    retro_get_system_av_info(&av);
    fprintf(stderr, "Core video rate: %.6f Hz\n", av.timing.fps);
    if (trace) puts("frame,runner_x,runner_y,runner_z,brown_x,brown_y,brown_z,brown_yaw,"
                    "van_x,van_y,van_z,van_yaw,cyan_x,cyan_y,cyan_z,cyan_yaw");
    for (frame = 1; frame <= last_frame; frame++) {
        retro_run();
        if (trace) trace_frame();
    }
    retro_unload_game();
    retro_deinit();
    fprintf(stderr, "Captured %u %s\n", captures, trace ? "RAM samples" : "non-null video callbacks");
    return captures && (!trace || (!ferror(stdout) && fflush(stdout) == 0)) ? 0 : 1;

usage:
    fprintf(stderr, "Usage: replay [--trace] /absolute/game.cue boot_end first_capture last_capture [button:start:end ...]\n");
    return 2;
}
