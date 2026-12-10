# Intrinsic Browser

<p align="center">
  <a href="https://kravitzlab.github.io/intrinsic_browser/">
    <img src="https://img.shields.io/badge/Launch-Intrinsic%20Browser-4f43a8?style=for-the-badge" alt="Launch Intrinsic Browser">
  </a>
</p>

A browser-based viewer for whole-cell patch-clamp recordings. Open local Axon Binary Format (ABF) files, inspect acquired channels, compare sweeps, and download a sweep as CSV. Recording data are processed in the browser.

## Use it

Choose or drop one or more ABF files, or click **Try sample data** to open a synthetic current-step recording. Select a sweep to inspect it, and use the checkboxes to overlay other sweeps. Drag across the plot to zoom, or use the zoom buttons. The overview and CSV use the active sweep and channel.

Use the **Exclude** button to remove sweeps from the F–I curve, passive measurements, spike shape and afterhyperpolarization summaries, and analysis CSV. Inclusion is tracked per recording and starts with all sweeps included. **Overlay** and raw sweep export remain available for excluded sweeps so you can inspect them. Click **Include** to restore one sweep or **Include all** to restore the full sweep set. **Overlay all** displays every sweep.

Baseline voltage and RMS noise use the command preamble when available and up to the first 100 ms otherwise. Sweep overview identifies the window and shows the command holding current when available. QC displays the selected voltage channel, or the first voltage channel when inspecting a non-voltage trace.

The viewer reads uncompressed ABF1 and ABF2 files and displays recorded channels in their stored units. Select a voltage channel to mark spike peaks. Detection uses an upward dV/dt crossing, a 20 ms peak search window, a 2 ms refractory window after the peak, and an adjustable minimum peak voltage. The calculations use unfiltered samples.

For supported internal rectangular current commands, the viewer shades the selected epoch. The viewer automatically calculates a firing rate for each sweep using peaks inside that epoch. Results update when you select an epoch or change spike detection settings. The F–I curve plots firing rate against the change in command current relative to the preceding epoch. Click a point to inspect its sweep. For nonspiking hyperpolarizing steps, input resistance uses the preceding epoch's mean voltage and the mean of the final 10% of the step. You can download these sweep results as CSV.

The F–I summary reports rheobase (the lowest step that evoked a spike), maximum mean and instantaneous firing rates, and the slope and R² of the ascending firing-rate branch. It uses the first part of the curve up to the first step at or above 80% of the maximum rate, matching the desktop analysis.

For nonspiking hyperpolarizing steps, the results also include membrane time constant (τ, in ms), fit R², and sag ratio. The time constant comes from a single-exponential fit from 10% of peak deflection to the voltage trough. Sag ratio is the fraction of the peak deflection recovered by steady state, using the trough from the first 80% and the mean of the last 20%. The estimates use raw data and can be compared with the desktop app with its low-pass filter turned off.

The current-step table also reports average spike height, half-width, rise and decay times, and fast afterhyperpolarization depth for spikes detected during the selected step. After a depolarizing step, medium and slow AHP are measured as the minimum of a 2 kHz zero-phase filtered trace within 100 ms and 1 s after current offset. Both values are relative to the pre-step baseline; the search windows overlap.

Download the per-spike table for individual peak, threshold, trough, width, rise/decay, AHP-depth and up/downstroke measurements. It includes all detected spikes from included sweeps, with spike times relative to sweep start and the selected step onset when the spike falls inside that step. The same export works for recordings without a supported current-step command.

Current-step analysis requires fixed-length episodic sweeps and an internal rectangular command in current units. Ramp, external waveform, and user-list protocols still support voltage viewing and sweep-wide spike detection.

## Run locally

From the project directory, run `npx --yes http-server .` and open the localhost URL it prints. The app itself has no runtime dependencies or build step. On GitHub Pages, publish the repository root.

Run `node --test` for the file-reader, analysis, F–I interaction and per-spike CSV checks. Development comparisons against [pyABF](https://github.com/swharden/pyABF) covered ABF1 and ABF2 files, one to four acquired channels, and variable-length sweeps.

The original [Intrinsic Browser](https://github.com/travis-open/intrinsic_browser) is a separate Python application with a broader analysis workflow.
