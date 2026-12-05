/* RGBA bridge for Leptonica 1.86.0. Pixels are opaque, upright sRGB from Canvas. */
#include "allheaders.h"
#include <stdint.h>

int normalize_rgba(uint8_t *rgba, int width, int height) {
    if (!rgba || width < 64 || height < 64 || width > 3072 || height > 3072)
        return 0;
    PIX *source = pixCreate(width, height, 32);
    if (!source) return 0;
    l_uint32 *pixels = pixGetData(source);
    for (int i = 0; i < width * height; ++i) {
        const uint8_t *p = rgba + 4 * i;
        composeRGBPixel(p[0], p[1], p[2], pixels + i);
    }

    /* Leptonica estimates a background map per RGB channel. Leave headroom
       above the target paper level to preserve light pencil and ruled lines. */
    int tile = L_MAX(8, L_MIN(32, L_MIN(width, height) / 35));
    PIX *flat = pixBackgroundNorm(source, NULL, NULL, tile, tile, 60,
                                  tile * tile / 4, 235, 2, 2);
    pixDestroy(&source);
    if (!flat) return 0;
    pixels = pixGetData(flat);
    for (int i = 0; i < width * height; ++i) {
        l_int32 r, g, b;
        extractRGBValues(pixels[i], &r, &g, &b);
        rgba[4*i] = r;
        rgba[4*i+1] = g;
        rgba[4*i+2] = b;
    }
    pixDestroy(&flat);
    return 1;
}

