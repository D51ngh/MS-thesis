# MS thesis: Decoding Drifting Noise

M.S. thesis research by **Daman Singh** (M.S. Quantum Technology, San José State University).
Advisors: Prof. Hilary Hurst and Prof. Robert Morelos-Zaragoza.

How slowly drifting (time-correlated) noise in superconducting qubits shows up in surface-code
error correction, and whether a decoder can use that memory to reduce logical errors.

## Live pages

| Page | What it is |
|---|---|
| [Research home](https://d51ngh.github.io/MS-thesis/) | Overview of the project and results so far |
| [Research summary](https://d51ngh.github.io/MS-thesis/report.html) | Question, model, worked example, results, next steps and limitations |
| [Surface Code Lab](https://d51ngh.github.io/MS-thesis/surface-lab.html) | Distance-3/5 surface code with drifting noise, Willow-level hardware errors and space-time MWPM; noise characterization from detection events; results |
| [Step-by-step walkthrough](https://d51ngh.github.io/MS-thesis/walkthrough.html) | From frequency noise to a decoded syndrome, one step at a time |
| [QuTiP check](https://d51ngh.github.io/MS-thesis/qutip.html) | Validation of the phase model against QuTiP |

## Results so far (simulation)

- With the number of drift errors held fixed, the suppression factor Λ does not change with the correlation time of
  independent qubit drift (Λ = 1.25 to 1.29 strong drift, 1.81 to 1.97 weak drift); longer memory even lowers the
  logical error rate slightly.
- The drift's correlation time and amplitude can be estimated from detection events alone: within 10% and 2 kHz,
  from 2 µs up with Willow-level errors and 100,000 shots, from 1 µs up with perfect hardware.

Details and limitations: [research summary, section 4](https://d51ngh.github.io/MS-thesis/report.html#results).

## Contents

- `*.html`, `css/`, `js/`: the interactive pages (plain HTML and JavaScript, no build step)
- `data/noise-default-run.json`: the saved run the Noise characterization tab opens on (inputs, seed and detection statistics)
- `vendor/katex/`: KaTeX for typesetting equations (MIT licence)
- `qutip_sim/`: QuTiP simulation of the phase model, with its output figure and data

Hardware error rates follow Google's published Willow values; other parameter values are illustrative, not device measurements.

Contact: dpsingh0996@gmail.com · [d51ngh.github.io](https://d51ngh.github.io)
