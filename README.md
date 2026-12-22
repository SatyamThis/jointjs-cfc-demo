# NEX / CFC Studio

Angular 20 standalone CFC editor built from the supplied
[MVP reference](jointjs-cfc-studio/README.md), using JointJS Core and Bootstrap 5.
The runnable application is in the root project's `src` directory; the reference
folder is preserved unchanged.

## Run

```bash
npm install
npm start
```

Open `http://localhost:4200`. To verify:

```bash
npm run build
npm run test:ci
```

## Editor

- Three-panel layout: searchable, category-filtered block library; grid canvas;
  properties inspector. Smaller screens use a stacked layout.
- Initial ADD → PID → AO signal-flow diagram.
- Click a library block to add it; drag blocks to reposition them.
- Port gestures never move the block. Drag the body outside the port area to move it.
- Drag a filled green output port to a hollow blue input on another block.
  Invisible 28-pixel port targets make ports easier to grab without enlarging the
  visible dots. Valid targets glow while dragging, and links snap within 28
  diagram units. Each input accepts one connection; outputs can fan out.
- Click a connection path or label to select it. The selected path turns blue and
  shows endpoint handles. Drag either handle to another valid port to reconnect.
  Invalid drops keep the original connection; input-to-input, output-to-output,
  unsupported ports, occupied inputs and self-connections are rejected.
- Disconnect the selected link with Delete/Backspace, the diagram toolbar's
  delete button, or **Disconnect link** in the inspector. Only the link is removed,
  not its blocks. The inspector also supports editing a link label.
- Select a block to edit its unique identifier and signal data type. Identifier
  edits commit when the input loses focus. Identifiers start with a letter or
  underscore and contain letters, digits or underscores.
- Delete a selected block using the inspector button or Delete/Backspace.
  Its attached connections are removed too.
- Undo/redo tracks additions, deletions, completed moves/connections,
  reconnections, property/label/input-value edits, dynamic inputs, loading and clearing
  (up to 50 snapshots, in memory). Loading/new workspace undo also restores the
  previous workspace identity; localStorage itself is not undone.
- Zoom from 25–160%, reset to 100%, or fit the diagram to the canvas.
- Clear canvas asks for confirmation and is undoable.

### Resizing blocks

Select a block and drag the diagonal-arrow corner handle, or use the **Size** section in the properties panel (width/height, Larger/Smaller). Width is 120–400 and height 100–400; height never drops below what the input ports need. Sizes are saved with the workspace and are undoable.

### Dynamic inputs

ADD, MUL (Multiply), AND, OR, MIN and MAX start with two inputs, A and B.
Select a supported block and use **Add Input** or **Remove Last Input** in its
input configuration section. Inputs are named C, D, ..., Z, AA, etc.
The minimum is two; these definitions have no maximum. Future types can configure
minimum/maximum counts in `src/app/cfc-model.ts`.

Ports use stable IDs. Adding inputs updates the existing element and expands its
height to keep the port layout spaced, without changing its identity, position,
properties or existing connections. Removing a connected extra input asks for
confirmation and removes only that input and its link. The action is undoable.
Input configuration is saved with the complete graph.

### Demo input/output values

Select a block (including by clicking a port) and use **Demo Inputs & Outputs**
in the inspector. Enter numeric values for unconnected arithmetic/analog inputs,
or choose TRUE/FALSE for logic inputs. AI exposes an **Analog input value** field.
Input changes commit on blur; Boolean selections commit immediately.

ADD, SUB, MUL, DIV, MIN, MAX, AND, OR and NOT calculate outputs automatically.
AI supplies a numeric signal; AO displays its incoming numeric value. Linked
inputs are read-only and use the upstream result instead of their stored literal.
Disconnecting an input restores its previously entered literal, if any.
Results recalculate after link edits, undo/redo and loading. Entered values are
stored in block metadata and survive workspace save/export/import. Calculated
results remain transient and are not written into port labels or graph JSON.

Use **Output decimal places** in the selected block's inspector to choose 0–10
decimal places (default **2**). This controls numeric output displays in the
inspector and the RAMP/CO canvas boxes, including trailing zeros. Each block's
setting is saved with the workspace and supports undo/redo. Calculations,
linked input values and full-value tooltips retain their original precision;
Boolean outputs remain TRUE/FALSE. Older workspaces also default to 2.

New library blocks:

- **DI / Digital Input** (I/O): choose TRUE/FALSE in the inspector and connect
  its VALUE output to a logic input or Control Output. Starts at FALSE.
- **RAMP / Dynamic Input** (I/O): starts at zero, adds a random floating-point
  increment from 0 to 5 once per second, and wraps at 100, retaining the remainder
  (`99 + 3` becomes `2`; exactly `100` becomes `0`). Its canvas box shows a live
  value using the selected decimal places (default 2); calculations use full precision.
- **CO / Control Output** (Control): connect any numeric or Boolean result to
  VALUE. The canvas box shows it in large bold text, truncating long values with
  an ellipsis. Hover over the block for the full value or unavailable/error reason.

Digital values, blocks and connections survive save/export/import. RAMP values
are transient: opening/importing or undoing a diagram resets them to zero.
Timer ticks do not mark the diagram dirty or create undo entries, and the timer
is stopped when the editor is destroyed. Selected-block outlines sit outside
the visible port circles instead of crossing them.

Missing values display **Unavailable**, not an assumed zero. Division by zero,
non-finite results, numeric/Boolean mismatches, feedback cycles and unsupported
PID evaluation produce explicit inspector messages. PID requires parameters
and a time-based runtime; it is not approximated or passed through.

### Workspace actions

| Action | Behavior |
| --- | --- |
| Save Workspace / Ctrl+S | Updates the current local workspace; asks for a name on the first save. |
| Save As | Creates a separate named local workspace with a new stable ID. |
| Open Workspace | Lists saved workspaces by name and date; choose one and click Open. |
| New Workspace | Clears the diagram and starts an unnamed workspace after confirmation. |
| Import JSON | Selects a JSON file and loads it as a new unsaved workspace. |
| Export JSON | Downloads the complete current workspace; does not mark unsaved changes as saved. |

New, Save As, Import and Export are in the existing header's **Workspace** menu.
The Open dialog also provides Import JSON. Save/load failures and successes appear
in the status bar; save/open dialog errors are also shown in the dialog.
Opening or importing asks for confirmation before replacing unsaved work.
The browser also warns before leaving with unsaved changes.

Named records are stored under `jointjs-cfc-workspaces` in localStorage, scoped to
the browser and origin. Refreshing starts the sample; use Open Workspace to reopen
your saved diagram. The old `jointjs-cfc-studio` record is offered as **Recovered
workspace** when no named-workspace storage exists.

Exports contain `{ version, id, name, updatedAt, graph }`; `graph` is the full
`graph.toJSON()` result. Import accepts this version-1 format or raw JointJS graph
JSON from the previous MVP. Imported backups receive a new local ID when saved, so
they cannot silently overwrite their original saved workspace.

Loading validates into a temporary JointJS graph before replacing the live graph,
then uses `graph.fromJSON()` without rebuilding cells. Positions, dimensions,
block properties, custom metadata, port definitions, links, labels, vertices,
styles and graph metadata are retained. Selection and endpoint tools are cleared;
the diagram is fitted to the canvas. Invalid/unsupported JSON leaves the current
diagram intact. Export backups before clearing browser storage.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl/Cmd+Z | Undo |
| Ctrl/Cmd+Shift+Z | Redo |
| Ctrl/Cmd+S | Save |
| Delete / Backspace | Delete selected block or disconnect selected link |
| Escape | Deselect |
| / | Focus library search |

Editor shortcuts do not override typing inside inputs or selects.

## MVP boundaries

This is a diagram authoring prototype with basic, combinational demo evaluation,
not a CFC/device runtime. Data types are editable metadata; REAL/INT/DINT ranges
are not enforced. Demo arithmetic/analog operations require numbers and logic
operations require Booleans. There is no PID runtime, feedback execution, backend
persistence, versioning, real-time I/O, deployment or collaboration.
Workspace validation supports this editor's standard Rectangle and Link shapes
and known CFC block types. Safe JSON SVG markup is preserved; active/external SVG
content and unsupported constructors or routing/layout names are rejected.
