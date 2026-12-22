# NEX / CFC Studio — Angular + JointJS MVP

A more polished UI-first CFC editor prototype using Angular standalone components, Bootstrap 5 and JointJS Core.

## Included
- Three-panel engineering editor layout: function library, diagram workspace, properties inspector.
- JointJS Graph and Paper with a subtle grid.
- Sample ADD → PID → AO signal-flow diagram.
- Function block palette with category filtering and search.
- Add blocks by clicking a library item.
- Move blocks on the canvas.
- Input and output ports.
- Basic output-to-input connection validation for interactive links.
- Select a block and edit its identifier and demo data type.
- Delete selected block.
- Zoom in/out/reset.
- Basic in-memory undo/redo history.
- Save diagram JSON to localStorage and download it.
- Load last saved diagram.
- Clear canvas.

## Not implemented (intentionally)
- Actual CFC/function execution.
- Engineering-grade type compatibility or validation.
- Backend/API persistence and diagram versioning.
- Production undo/redo guarantees for every interaction.
- Real-time values, alarms, device integration or runtime deployment.

## Setup

Create an Angular standalone project:

```bash
npx @angular/cli@latest new jointjs-cfc-studio --standalone --routing=false --style=scss --skip-tests --file-name-style-guide=2016
cd jointjs-cfc-studio
```

Install dependencies:

```bash
npm install @joint/core bootstrap
```

Copy these files from this archive into the generated project, replacing existing files:

```text
src/app/app.component.ts
src/app/app.component.html
src/app/app.component.scss
src/styles.scss
```

Run:

```bash
ng serve --open
```

## Notes
- The sample diagram is created in code when the app starts.
- The diagram model is JointJS Graph JSON (`graph.toJSON()` / `graph.fromJSON()`).
- Custom CFC metadata is stored on each element under the `cfc` property.
- This prototype uses JointJS Core only. It does not require JointJS+.
