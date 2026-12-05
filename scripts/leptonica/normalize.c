/* RGBA bridge for Leptonica 1.86.0. Pixels are opaque, upright sRGB from Canvas. */
#include "allheaders.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum {
    CHANNELS = 3,
    BOX_AREA = 9,
    PAPER_CELL = 64,
    MAX_DELTA = BOX_AREA * 255,
    HISTOGRAM_BINS = 2 * MAX_DELTA + 1
};

typedef struct {
    int lower;
    int upper;
    float weight;
} Sample;

static int nearest_integer(int numerator, int denominator) {
    int whole = numerator / denominator;
    int twice_remainder = 2 * (numerator % denominator);
    return whole + (twice_remainder > denominator ||
                    (twice_remainder == denominator && whole % 2));
}

static void horizontal_sums(const l_uint32 *row, int width, uint16_t *sums) {
    int left = GET_DATA_BYTE(row, 0);
    int center = left;
    for (int x = 0; x < width; ++x) {
        int right = GET_DATA_BYTE(row, L_MIN(x + 1, width - 1));
        sums[x] = left + center + right;
        left = center;
        center = right;
    }
}

static int estimate_paper(const uint8_t *rgba, int width, int height,
                          uint16_t *paper, uint16_t *rows) {
    /* Keep the estimate at image resolution so a hard shadow doesn't spill across tiles.
       Close over dark handwriting, then use a 3 × 3 box to suppress isolated noise. */
    int radius = L_MAX(1, nearest_integer(3 * L_MIN(width, height), 500));
    int diameter = 2 * radius + 1;
    for (int channel = 0; channel < CHANNELS; ++channel) {
        PIX *plane = pixCreate(width, height, 8);
        if (!plane) return 0;
        l_uint32 *data = pixGetData(plane);
        int stride = pixGetWpl(plane);
        for (int y = 0; y < height; ++y) {
            l_uint32 *row = data + y * stride;
            const uint8_t *pixel = rgba + 4 * y * width + channel;
            for (int x = 0; x < width; ++x)
                SET_DATA_BYTE(row, x, pixel[4 * x]);
        }
        PIX *closed = pixCloseGray(plane, diameter, diameter);
        pixDestroy(&plane);
        if (!closed) return 0;
        data = pixGetData(closed);
        stride = pixGetWpl(closed);
        uint16_t *previous = rows;
        uint16_t *current = rows + width;
        uint16_t *next = rows + 2 * width;
        horizontal_sums(data, width, current);
        memcpy(previous, current, width * sizeof(*current));
        for (int y = 0; y < height; ++y) {
            horizontal_sums(data + L_MIN(y + 1, height - 1) * stride, width, next);
            uint16_t *sum = paper + CHANNELS * y * width + channel;
            for (int x = 0; x < width; ++x)
                sum[CHANNELS * x] = previous[x] + current[x] + next[x];
            uint16_t *reusable = previous;
            previous = current;
            current = next;
            next = reusable;
        }
        pixDestroy(&closed);
    }
    return 1;
}

static float paper_offset(const uint16_t *histogram, int count) {
    /* Linearly interpolate the 42nd percentile of the plausible paper residuals. */
    int rank = 42 * (count - 1);
    int lower = rank / 100;
    int upper = (rank + 99) / 100;
    int bin = 0;
    int cumulative = histogram[bin];
    while (cumulative <= lower) cumulative += histogram[++bin];
    int lower_bin = bin;
    while (cumulative <= upper) cumulative += histogram[++bin];
    float fraction = (rank % 100) / 100.0f;
    float offset = ((lower_bin - MAX_DELTA) + fraction * (bin - lower_bin)) / BOX_AREA;
    return L_MIN(13.0f, L_MAX(0.0f, offset));
}

static void estimate_offsets(const uint8_t *rgba, const uint16_t *paper, int width, int height,
                             float *offsets, int columns, int rows, uint16_t *histograms) {
    /* The closing favors bright pixels. Estimate its local bias from pixels that
       could be paper, excluding dark ink and strongly misestimated highlights. */
    for (int row = 0; row < rows; ++row) {
        int top = row * height / rows;
        int bottom = (row + 1) * height / rows;
        for (int column = 0; column < columns; ++column) {
            int left = column * width / columns;
            int right = (column + 1) * width / columns;
            memset(histograms, 0, CHANNELS * HISTOGRAM_BINS * sizeof(*histograms));
            int count = 0;
            for (int y = top; y < bottom; ++y) {
                for (int x = left; x < right; ++x) {
                    int index = y * width + x;
                    const uint8_t *pixel = rgba + 4 * index;
                    const uint16_t *sum = paper + CHANNELS * index;
                    int red = sum[0] - BOX_AREA * pixel[0];
                    int green = sum[1] - BOX_AREA * pixel[1];
                    int blue = sum[2] - BOX_AREA * pixel[2];
                    int luminance = 2126 * red + 7152 * green + 722 * blue;
                    if (luminance <= -9 * BOX_AREA * 10000 || luminance >= 24 * BOX_AREA * 10000)
                        continue;
                    ++histograms[MAX_DELTA + red];
                    ++histograms[HISTOGRAM_BINS + MAX_DELTA + green];
                    ++histograms[2 * HISTOGRAM_BINS + MAX_DELTA + blue];
                    ++count;
                }
            }
            float *cell = offsets + CHANNELS * (row * columns + column);
            for (int channel = 0; channel < CHANNELS; ++channel) {
                cell[channel] = 0.0f;
                if (10 * count > 3 * (right - left) * (bottom - top))
                    cell[channel] = paper_offset(histograms + channel * HISTOGRAM_BINS, count);
            }
        }
    }
}

static Sample field_sample(int pixel, int length, int cells) {
    float position = (pixel + 0.5f) * cells / length - 0.5f;
    position = L_MIN((float)(cells - 1), L_MAX(0.0f, position));
    int lower = (int)position;
    return (Sample){lower, L_MIN(lower + 1, cells - 1), position - lower};
}

static float interpolate(float a, float b, float weight) {
    return a + (b - a) * weight;
}

static void relative_ink(const uint8_t *pixel, const uint16_t *paper, const float *offsets,
                         int columns, Sample x, Sample y, float ink[CHANNELS]) {
    const float *top = offsets + CHANNELS * y.lower * columns;
    const float *bottom = offsets + CHANNELS * y.upper * columns;
    for (int c = 0; c < CHANNELS; ++c) {
        float a = interpolate(top[CHANNELS * x.lower + c], top[CHANNELS * x.upper + c], x.weight);
        float b = interpolate(bottom[CHANNELS * x.lower + c], bottom[CHANNELS * x.upper + c], x.weight);
        float field = paper[c] / (float)BOX_AREA - interpolate(a, b, y.weight);
        ink[c] = (field - pixel[c]) / L_MAX(55.0f, field - 8.0f);
    }
}

static void ink_row(const uint8_t *rgba, const uint16_t *paper, const float *offsets,
                    int width, int columns, const Sample *samples, Sample row, float *strength) {
    for (int x = 0; x < width; ++x) {
        float ink[CHANNELS];
        relative_ink(rgba + 4 * x, paper + CHANNELS * x, offsets, columns, samples[x], row, ink);
        strength[x] = L_MAX(ink[0], L_MAX(ink[1], ink[2]));
    }
}

static void whiten(uint8_t *rgba, const uint16_t *paper, int width, int height,
                   const float *offsets, int columns, int rows, Sample *samples, float *strength) {
    for (int x = 0; x < width; ++x)
        samples[x] = field_sample(x, width, columns);

    float *previous = strength;
    float *current = strength + width;
    float *next = strength + 2 * width;
    ink_row(rgba, paper, offsets, width, columns, samples, field_sample(0, height, rows), current);
    memcpy(previous, current, width * sizeof(*current));
    for (int y = 0; y < height; ++y) {
        Sample row = field_sample(y, height, rows);
        if (y + 1 < height) {
            int next_index = (y + 1) * width;
            ink_row(rgba + 4 * next_index, paper + CHANNELS * next_index, offsets,
                    width, columns, samples, field_sample(y + 1, height, rows), next);
        } else {
            memcpy(next, current, width * sizeof(*current));
        }
        for (int x = 0; x < width; ++x) {
            int left = L_MAX(x - 1, 0);
            int right = L_MIN(x + 1, width - 1);
            float average = (previous[left] + previous[x] + previous[right]
                           + current[left] + current[x] + current[right]
                           + next[left] + next[x] + next[right]) / BOX_AREA;

            /* Whiten low-contrast paper gradually. A shared weight keeps colored ink
               and the neighborhood term keeps single-pixel noise from driving the curve. */
            float level = (0.72f * current[x] + 0.28f * average - 0.037f) / (0.074f - 0.037f);
            float t = L_MIN(1.0f, L_MAX(0.0f, level));
            float weight = t * t * (3.0f - 2.0f * t);
            int index = y * width + x;
            uint8_t *pixel = rgba + 4 * index;
            float ink[CHANNELS];
            relative_ink(pixel, paper + CHANNELS * index, offsets, columns, samples[x], row, ink);
            for (int c = 0; c < CHANNELS; ++c) {
                float output = 255.0f * (1.0f - L_MAX(0.0f, ink[c]) * weight);
                pixel[c] = (uint8_t)(L_MAX(0.0f, output) + 0.5f);
            }
        }
        float *reusable = previous;
        previous = current;
        current = next;
        next = reusable;
    }
}

int normalize_rgba(uint8_t *rgba, int width, int height) {
    if (!rgba || width < 64 || height < 64 || width > 3072 || height > 3072)
        return 0;
    int columns = nearest_integer(width, PAPER_CELL);
    int rows = nearest_integer(height, PAPER_CELL);
    uint16_t *paper = malloc((size_t)width * height * CHANNELS * sizeof(*paper));
    uint16_t *box = malloc((size_t)3 * width * sizeof(*box));
    uint16_t *histograms = malloc(CHANNELS * HISTOGRAM_BINS * sizeof(*histograms));
    float *offsets = malloc((size_t)columns * rows * CHANNELS * sizeof(*offsets));
    Sample *samples = malloc((size_t)width * sizeof(*samples));
    float *strength = malloc((size_t)3 * width * sizeof(*strength));
    int ok = paper && box && histograms && offsets && samples && strength;
    if (ok) ok = estimate_paper(rgba, width, height, paper, box);
    free(box);
    if (ok) {
        estimate_offsets(rgba, paper, width, height, offsets, columns, rows, histograms);
        whiten(rgba, paper, width, height, offsets, columns, rows, samples, strength);
    }
    free(histograms);
    free(strength);
    free(samples);
    free(offsets);
    free(paper);
    return ok;
}

