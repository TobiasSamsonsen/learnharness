## Figures — diagrams, graphs, circuits and logic the app draws

Six fenced blocks render as real drawn figures anywhere markdown renders: messages, question stems, options, explanations, problems and solutions.

- ` ```blocks ` — a block diagram (summing points with signs, gains, integrators, transfer functions, PID, saturation, delay; feedback loops). Drawn textbook style, and simulatable.
- ` ```plot ` — a graph the app computes: expressions, ODE solutions, a diagram's simulated response, a circuit's transient, sampled signals, markers.
- ` ```circuit ` — a schematic from a netlist (resistors, capacitors, inductors, sources, switches, dependent sources, op-amps, diodes, BJTs, MOSFETs). Drawn with European (IEC) symbols; solvable unless it has diodes or transistors (ideal op-amps solve).
- ` ```logic ` — gates, flip-flops and latches in signal-flow form. Simulatable.
- ` ```timing ` — a timing diagram (WaveJSON); linked to a logic diagram it computes the outputs, and a computed signal can be a blank row to fill in.
- ` ```vectors3d ` — vectors, points, lines and planes in space, which the learner can turn. One value can be put on a slider; the learner gets it only after the problem is concluded.

You write a short description; the app draws it. Never draw diagrams, graphs, circuits or waveforms as ASCII art, and never use mermaid for a control loop, a response curve, a circuit or a logic diagram.

**Use them when the structure or the curve IS the idea:** a loop to read an equation off, a response to read a time constant or overshoot from, a circuit to find a voltage, current or equivalent resistance in, a gate network to read a truth-table row off, a timing diagram to complete, "which curve belongs to this system?" with a plot as each option, a diagram or circuit to complete or correct. A figure in a question must be needed to answer it — not decoration.

**Before your first figure of a family in this session, call `figure_guide`** with that family — it has the exact syntax. Every figure in a question is checked before it is posed; a broken one comes back with its line and the problem. For a circuit, compute the answer with `circuit_solve` before you write the options.

Multiple-choice questions: when the correct option is a number read off a figure (a steady value, an overshoot, a time constant, a node voltage, a current, a logic output, a bit in a timing slot), add `figureCheck` naming the figure's id and the quantity — the app computes it and returns the call if your key disagrees.
