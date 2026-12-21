# Lazy workspace loading benchmark

## Workspace search split

The command palette now loads project search and source previews on demand. Search is preloaded on visible trigger focus, pointer entry or the keyboard shortcut. The production Edge comparison used four alternating runs, cache disabled, a 1280×900 viewport, 100 synthetic tasks and 150 ms of keyboard-focus dwell. The report is in `.data/benchmark-palette-preload.json`.

Home startup p95 was 300.32 ms before and 276.25 ms after the split. First Activity navigation p95 was 384.94 ms and 389.59 ms, while first Tasks navigation was 139.60 ms and 154.54 ms. JavaScript transferred across all visited views was 874,679 and 866,931 bytes. These samples show a smaller transfer and a Tasks navigation regression. The sample does not establish a general latency improvement. The real Edge search smoke verifies keyboard operation, scoped results, hash-bound preview and focus restoration.

The Windows Edge comparison of `e453d80^` and `e453d80` ran on a 12th Gen Intel Core i5-12450H with 16.89 GB of memory, Node 24.21.0 and Edge 159.0.4402.72. Both revisions were independently built from archived source with frozen offline dependencies. The benchmark used four alternating runs per revision, a fresh page with cache disabled, a 1280×900 viewport and 100 synthetic tasks. Each view was opened six times per run.

| View | Baseline p50 / p95 ms | Candidate p50 / p95 ms |
| --- | ---: | ---: |
| Home startup | 313.74 / 506.03 | 329.03 / 459.83 |
| Activity first | 217.93 / 276.65 | 274.72 / 511.64 |
| Tasks first | 134.89 / 175.51 | 170.95 / 207.57 |
| Inbox first | 55.90 / 68.53 | 66.02 / 89.50 |
| Activity warm | 70.46 / 102.60 | 81.28 / 96.86 |
| Tasks warm | 73.33 / 94.78 | 74.16 / 105.08 |
| Inbox warm | 54.17 / 71.70 | 59.16 / 89.51 |

The initial uncompressed index JavaScript decreased from 770,487 to 691,120 bytes. Total JavaScript transfer after visiting all measured screens was 844,595 and 841,270 bytes respectively. First navigation to the deferred views incurred additional latency in this sample. Four first-navigation samples are insufficient for a reliable tail-latency conclusion.

To repeat, build each revision in its own directory with its own dependency installation. From the current repository run `pnpm exec tsx scripts/benchmark-lazy-workspaces.ts <baseline-web-dist> <candidate-web-dist>`. The script emits JSON with individual timings, percentiles, host details and transfer sizes. Timings include CDP round trips, polling and two animation frames. This synthetic browser test does not establish native WebView2, physical-device, screen-reader or long-session performance acceptance.

## Intent preloading comparison

An additional independent build compared `e453d80` with the same source plus Activity/Inbox and Tasks intent loaders and navigation focus/pointer handlers (the preload changes in `6ece39d`). Both builds passed. Four alternating runs per revision used cache disabled and a 150 ms keyboard-focus dwell before each click. The host was under substantial concurrent load. First-navigation observations have only four samples per revision.

The intent preloading change was subsequently removed because this comparison did not demonstrate a first-navigation benefit. The results below describe the historical experiment.

| View | Baseline click p50 / p95 ms | Preload click p50 / p95 ms | Baseline intent-to-ready p50 / p95 ms | Preload intent-to-ready p50 / p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Activity first | 300.02 / 315.88 | 339.25 / 394.71 | 552.92 / 1345.48 | 688.06 / 1308.57 |
| Tasks first | 254.04 / 281.83 | 387.12 / 524.05 | 444.37 / 506.22 | 566.19 / 719.01 |
| Inbox first | 101.78 / 122.13 | 107.93 / 119.60 | 266.18 / 289.88 | 275.46 / 281.80 |
| Activity warm | 151.48 / 264.45 | 137.76 / 205.93 | 326.63 / 437.11 | 312.24 / 383.84 |
| Tasks warm | 123.52 / 153.57 | 135.54 / 174.41 | 306.30 / 358.60 | 310.24 / 349.30 |
| Inbox warm | 89.33 / 121.29 | 101.23 / 123.02 | 263.40 / 293.87 | 266.91 / 291.57 |

Home startup was 872.07 / 2031.34 ms for baseline and 1064.94 / 1111.22 ms for the candidate. This run does not demonstrate a first-navigation speedup. The warm Activity samples improved, while first Tasks navigation regressed. Repeat under controlled load before using these values to set a budget.

Use `pnpm exec tsx scripts/benchmark-lazy-workspaces.ts <baseline-web-dist> <candidate-web-dist> --intent` to repeat. Intent-to-ready includes the focus dwell and click timing excludes it. Browser cleanup reported a retained isolated profile after the measurements completed. No physical pointer hover or native WebView2 measurement was performed.
