/* Sample the game's evaluated player joints, not video frames or whole RAM. */
#include "libretro.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static unsigned tick;
static bool environment(unsigned cmd, void *data) {
    switch (cmd) {
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)data = true; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)data = "."; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
        struct retro_variable *v = data;
        if (strcmp(v->key, "pcsx_rearmed_bios")) return false;
        v->value = "HLE"; return true;
    }
    default: return false;
    }
}
static void video(const void *p, unsigned w, unsigned h, size_t pitch) { (void)p; (void)w; (void)h; (void)pitch; }
static void audio(int16_t l, int16_t r) { (void)l; (void)r; }
static size_t batch(const int16_t *p, size_t n) { (void)p; return n; }
static void poll(void) {}
static int16_t input(unsigned port, unsigned device, unsigned index, unsigned button) {
    if (port || device != RETRO_DEVICE_JOYPAD || index || tick <= 180) return 0;
    if (tick > 1800) return button == RETRO_DEVICE_ID_JOYPAD_B && tick >= 1884 && tick < 1889;
    return (button == RETRO_DEVICE_ID_JOYPAD_START && tick % 120 < 5) ||
           (button == RETRO_DEVICE_ID_JOYPAD_A && tick % 120 >= 60 && tick % 120 < 65);
}

static bool sample(FILE *out) {
    const uint8_t *ram = retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM);
    const unsigned joints = 0xd8734, stride = 80;
    if (!ram || retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM) < joints + 16 * stride) return false;
    if (fwrite(ram + joints - stride + 24, 4, 1, out) != 1) return false;
    for (unsigned i = 0; i < 16; i++) {
        const uint8_t *joint = ram + joints + i * stride;
        if (fwrite(joint, 18, 1, out) != 1 || fwrite(joint + 20, 12, 1, out) != 1 ||
            fwrite(joint + 68, 4, 1, out) != 1) return false;
    }
    return true;
}

int main(int argc, char **argv) {
    if (argc != 3) return 1;
    FILE *out = fopen(argv[2], "wbx");
    if (!out) return 1;
    retro_set_environment(environment); retro_set_video_refresh(video);
    retro_set_audio_sample(audio); retro_set_audio_sample_batch(batch);
    retro_set_input_poll(poll); retro_set_input_state(input);
    retro_init();
    struct retro_game_info disc = {.path = argv[1]};
    if (!retro_load_game(&disc)) return 1;
    retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
    for (tick = 1; tick <= 2231; tick++) {
        retro_run();
        if (!(tick & 1)) continue;
        if ((tick >= 1853 && tick < 1881) || (tick >= 1885 && tick <= 1907) || tick >= 2153) {
            if (!sample(out)) return 1;
        }
    }
    retro_unload_game(); retro_deinit();
    return fclose(out) != 0;
}
