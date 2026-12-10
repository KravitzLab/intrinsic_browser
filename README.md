# Intrinsic Browser

A browser-based viewer for whole-cell patch-clamp recordings. Open local Axon Binary Format (ABF) files, inspect acquired channels, compare sweeps, and download a sweep as CSV. Recording data are processed in the browser.

## Use it

Choose or drop one or more ABF files, or click **Try sample data** to open a synthetic current-step recording. Select a sweep to inspect it, and use the checkboxes to overlay other sweeps. Drag across the plot to zoom, or use the zoom buttons. The overview and CSV use the active sweep and channel.

This version reads uncompressed ABF1 and ABF2 files. It displays acquired ADC channels in their stored units. For current recorded as an ADC channel, select that channel to inspect it. DAC command reconstruction, epoch detection, passive properties, spike features, F–I analysis, and desktop session compatibility are outside this first release.

## Run locally

From the project directory, run `npx --yes http-server .` and open the localhost URL it prints. The app itself has no runtime dependencies or build step. On GitHub Pages, publish the repository root.

Run `node --test` for the reader checks. Development comparisons against [pyABF](https://github.com/swharden/pyABF) covered ABF1 and ABF2 files, one to four acquired channels, and variable-length sweeps.

The original [Intrinsic Browser](https://github.com/travis-open/intrinsic_browser) is a separate Python application with a broader analysis workflow.
