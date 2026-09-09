# Workbench design

Palette: paper white #f7f9fc, ink navy #19324b, structural blue #234b72, observation teal #13786f, intervention violet #7355ad, assumption amber #966713. Use system humanist sans (Segoe UI / sans-serif) for controls and tabular numeric figures; no fetched fonts or images. Left-aligned labels and paragraphs.

Layout: an editable experiment rail beside the physical system and its comparison output. A chain diagram is the visual anchor; outcomes appear in a comparison table rather than interchangeable statistic cards. The input rail has baseline tick marks, native keyboard-operable sliders and numeric inputs. The bottom area exposes equations, distributions, trace data and the JSON model.

```
CI Value Lab                        Save / Export / Import
Evidence legend and model status
[ scenario controls ] [ GC dependency graph             ]
[ jobs, fleet,      ] [ baseline vs scenario table        ]
[ attention, effort] [ fleet curve + capacity accounting ]
                     [ trace, equations, editable model ]
```

Review against brief: emphasize the causal build chain and shared pool curve, avoiding decorative financial “ROI” hero numbers. Evidence has text and shape as well as color: measured solid marker, assumed dashed boundary, example hollow marker, scenario violet thumb. Baseline edits are a distinct explicit action. Use native details and tables to keep dense modeling material inspectable. Local-only assets and JSON portability support workplace use.

The variable-contribution graph now leads the workspace. Four columns connect grouped inputs, derived/simulated quantities and cost channels, terminating at overall cost delta. Existing colors distinguish formulas, simulation and valuation assumptions. Native buttons select nodes and expose formula, direct relationships, individual values and provenance; scrolling and an expanded view preserve readable text. A reconciliation strip keeps the additive cost result available outside the graph canvas. Edge width is uniform because nonlinear dependencies do not provide an additive allocation to individual inputs.
