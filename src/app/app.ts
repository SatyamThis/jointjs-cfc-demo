import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { dia, elementTools, highlighters, linkTools, shapes, util } from '@joint/core';
import { BlockKind, BlockMetadata, DATA_TYPES, DataType, DEFAULT_OUTPUT_DECIMAL_PLACES, INPUT_CONFIG, MAX_OUTPUT_DECIMAL_PLACES, SignalValue, inputName, isLogicBlock, isOutputDecimalPlaces } from './cfc-model';
import { BlockEvaluation, EvaluationService } from './evaluation.service';
import { WorkspaceRecord, WorkspaceService } from './workspace.service';

interface BlockDefinition {
  type: BlockKind;
  title: string;
  category: string;
  color: string;
  accent: string;
  inputs: string[];
  outputs: string[];
  description: string;
}

interface HistoryEntry {
  graph: dia.Graph.JSON;
  workspaceId: string | null;
  workspaceName: string;
}

const MIN_BLOCK_WIDTH = 120;
const MAX_BLOCK_WIDTH = 400;
const MAX_BLOCK_HEIGHT = 400;
const PORT_SPACING = 28;

// Bottom-right drag handle; the size callbacks keep clamping and history in the component.
class ResizeHandle extends elementTools.Control {
  override children: dia.MarkupJSON = [
    {
      tagName: 'g', selector: 'handle',
      // Transparent hit area plus a diagonal double-headed arrow drawn just inside the corner.
      children: [
        { tagName: 'rect', attributes: { x: -22, y: -22, width: 28, height: 28, fill: 'transparent', 'pointer-events': 'all' } },
        { tagName: 'g', attributes: { transform: 'translate(-9 -9)', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, children: [
          { tagName: 'path', attributes: { d: 'M -7 -7 L 7 7 M 0 7 H 7 V 0 M 0 -7 H -7 V 0', stroke: '#fff', 'stroke-width': 5 } },
          { tagName: 'path', attributes: { d: 'M -7 -7 L 7 7 M 0 7 H 7 V 0 M 0 -7 H -7 V 0', stroke: '#2c72c7', 'stroke-width': 2 } },
        ] },
      ],
    },
    { tagName: 'rect', selector: 'extras', attributes: {
      'pointer-events': 'none', fill: 'none', stroke: '#33334F', 'stroke-dasharray': '2,4', rx: 5, ry: 5,
    } },
  ];
  static resize: (element: dia.Element, width: number, height: number) => void = () => undefined;
  static done: () => void = () => undefined;
  protected override getPosition(view: dia.ElementView): dia.Point {
    const { width, height } = view.model.size();
    return { x: width, y: height };
  }
  protected override setPosition(view: dia.ElementView, coordinates: { x: number; y: number }): void {
    ResizeHandle.resize(view.model, coordinates.x, coordinates.y);
  }
  protected override onPointerUp(evt: dia.Event): void {
    super.onPointerUp(evt);
    ResizeHandle.done();
  }
}

@Component({
  selector: 'app-root',
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements AfterViewInit, OnDestroy {
  @ViewChild('paperHost', { static: true }) paperHost!: ElementRef<HTMLDivElement>;
  @ViewChild('canvasContainer', { static: true }) canvasContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('searchInput', { static: true }) searchInput!: ElementRef<HTMLInputElement>;
  @ViewChild('workspaceDialog', { static: true }) workspaceDialog!: ElementRef<HTMLDialogElement>;

  readonly graph = new dia.Graph({}, { cellNamespace: shapes });
  paper!: dia.Paper;
  selectedElement: dia.Element | null = null;
  selectedLink: dia.Link | null = null;
  selectedName = '';
  selectedType = '';
  selectedDataType: DataType = 'REAL';
  evaluations = new Map<dia.Cell.ID, BlockEvaluation>();
  zoom = 100;
  blockCount = 0;
  linkCount = 0;
  activeCategory = 'All blocks';
  searchTerm = '';
  statusMessage = 'All changes are local to this demo';
  hasError = false;
  private resizeObserver?: ResizeObserver;
  private dynamicInputTimer?: ReturnType<typeof setInterval>;
  private idCounter = 1;
  workspaceId: string | null = null;
  workspaceName = 'Demo_Process_01';
  workspaceDialogMode: 'save-as' | 'open' = 'open';
  workspaceNameDraft = '';
  workspaceChoices: WorkspaceRecord[] = [];
  workspaceChoice = '';
  dialogError = '';
  private history: HistoryEntry[] = [];
  private historyIndex = -1;
  private readonly savedSnapshots = new Map<string, string>();
  readonly categories = ['All blocks', 'Arithmetic', 'Logic', 'Control', 'I/O'];
  readonly dataTypes = DATA_TYPES;
  readonly blockDefinitions: BlockDefinition[] = [
    { type: 'ADD', title: 'Addition', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Adds all input values.' },
    { type: 'SUB', title: 'Subtraction', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Subtracts the second input from the first.' },
    { type: 'MUL', title: 'Multiply', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Multiplies all input values.' },
    { type: 'DIV', title: 'Division', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Divides the first input by the second.' },
    { type: 'AND', title: 'Logical AND', category: 'Logic', color: '#E8F8F1', accent: '#15966A', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'TRUE when all inputs are TRUE.' },
    { type: 'OR', title: 'Logical OR', category: 'Logic', color: '#E8F8F1', accent: '#15966A', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'TRUE when any input is TRUE.' },
    { type: 'NOT', title: 'Logical NOT', category: 'Logic', color: '#E8F8F1', accent: '#15966A', inputs: ['IN'], outputs: ['OUT'], description: 'Inverts a Boolean input.' },
    { type: 'PID', title: 'PID Controller', category: 'Control', color: '#FFF4E3', accent: '#C47A18', inputs: ['PV', 'SP', 'MAN'], outputs: ['OUT'], description: 'Proportional-integral-derivative controller.' },
    { type: 'AI', title: 'Analog Input', category: 'I/O', color: '#F3ECFF', accent: '#8054C7', inputs: [], outputs: ['VALUE'], description: 'Represents an analog input signal.' },
    { type: 'AO', title: 'Analog Output', category: 'I/O', color: '#F3ECFF', accent: '#8054C7', inputs: ['VALUE'], outputs: [], description: 'Represents an analog output signal.' },
    { type: 'MIN', title: 'Minimum', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['A', 'B'], outputs: ['OUT'], description: 'Returns the smallest input value.' },
    { type: 'MAX', title: 'Maximum', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['A', 'B'], outputs: ['OUT'], description: 'Returns the largest input value.' },
    { type: 'DI', title: 'Digital Input', category: 'I/O', color: '#E8F8F1', accent: '#15966A', inputs: [], outputs: ['VALUE'], description: 'Supplies a TRUE or FALSE digital signal.' },
    { type: 'RAMP', title: 'Dynamic Input', category: 'I/O', color: '#F3ECFF', accent: '#8054C7', inputs: [], outputs: ['VALUE'], description: 'Adds a random float from 0 to 5 every second, wrapping at 100. Restarts at zero when loaded.' },
    { type: 'CO', title: 'Control Output', category: 'Control', color: '#E8F8F1', accent: '#15966A', inputs: ['VALUE'], outputs: [], description: 'Displays its connected numeric or Boolean value on the canvas. Hover for the complete value.' },
  ];

  constructor(
    private readonly changeDetector: ChangeDetectorRef,
    private readonly workspaces: WorkspaceService,
    private readonly evaluator: EvaluationService,
  ) {}

  ngAfterViewInit(): void {
    const host = this.paperHost.nativeElement;
    const container = this.canvasContainer.nativeElement;
    const updateValueDisplay = (view: dia.ElementView) => this.updateValueDisplay(view);
    class ValueElementView extends dia.ElementView {
      override update(...args: Parameters<dia.ElementView['update']>): void {
        super.update(...args);
        updateValueDisplay(this);
      }
    }
    this.paper = new dia.Paper({
      el: host,
      model: this.graph,
      width: container.clientWidth || 900,
      height: container.clientHeight || 600,
      gridSize: 10,
      drawGrid: { name: 'mesh', args: { color: '#e6edf5', thickness: 1 } },
      background: { color: '#fbfcfe' },
      cellViewNamespace: shapes,
      elementView: ValueElementView,
      interactive: { elementMove: true, linkMove: false, labelMove: false },
      defaultLink: () => this.createLink(),
      linkPinning: false,
      markAvailable: true,
      snapLinks: { radius: 28 },
      defaultConnectionPoint: { name: 'anchor', args: { offset: 7 } },
      validateMagnet: (view, magnet) => this.isSupportedPort(view, magnet, 'out'),
      validateConnection: (sourceView, sourceMagnet, targetView, targetMagnet, _end, linkView) => {
        if (!sourceMagnet || !targetMagnet
          || !this.isSupportedPort(sourceView, sourceMagnet, 'out')
          || !this.isSupportedPort(targetView, targetMagnet, 'in')
          || sourceView === targetView) return false;
        return !this.graph.getLinks().some(link => link !== linkView.model
          && link.target().id === targetView.model.id
          && link.target().port === this.magnetPort(targetMagnet)?.getAttribute('port'));
      },
    });
    this.paper.on('element:pointerclick', (view: dia.ElementView) => this.selectElement(view.model));
    this.paper.on('element:pointerdown', (view: dia.ElementView, event: dia.Event) => {
      if (event.target instanceof Element && event.target.closest('.joint-port')) {
        view.preventDefaultInteraction(event);
        this.selectElement(view.model);
      }
    });
    this.paper.on('element:magnet:pointerdown', (view: dia.ElementView, event: dia.Event, magnet: SVGElement) => {
      // Passive magnets otherwise fall back to element dragging. Outputs must still start links.
      if (!this.isSupportedPort(view, magnet, 'out')) view.preventDefaultInteraction(event);
      this.selectElement(view.model);
    });
    this.paper.on('link:pointerclick', (view: dia.LinkView) => this.selectLink(view.model));
    this.paper.on('blank:pointerclick', () => this.clearSelection());
    // Capture only the final endpoints, not the temporary disconnection during an endpoint drag.
    this.paper.on('element:pointerup link:pointerup', () => this.captureHistory());
    this.paper.on('link:connect', () => {
      this.setStatus('Connection updated');
    });
    this.graph.on('reset', () => this.evaluator.resetDynamicInputs());
    this.graph.on('add remove reset change', () => {
      this.blockCount = this.graph.getElements().length;
      this.linkCount = this.graph.getLinks().length;
      this.refreshEvaluations();
    });
    this.graph.on('remove', (cell: dia.Cell) => {
      if (cell === this.selectedLink || cell === this.selectedElement) this.clearSelection();
    });
    this.graph.on('batch:stop', (options: { batchName: string }) => {
      if (options.batchName === 'arrowhead-move') this.captureHistory();
    });
    this.resizeObserver = new ResizeObserver(() => {
      this.paper.setDimensions(container.clientWidth, container.clientHeight);
    });
    this.resizeObserver.observe(container);
    const add = this.createBlock(this.blockDefinitions[0], 70, 160);
    const pid = this.createBlock(this.blockDefinitions[7], 310, 160);
    const output = this.createBlock(this.blockDefinitions[9], 550, 160);
    this.graph.addCells([add, pid, output]);
    this.graph.addCells([
      this.createLink().source({ id: add.id, port: 'out_0' }).target({ id: pid.id, port: 'in_0' }),
      this.createLink().source({ id: pid.id, port: 'out_0' }).target({ id: output.id, port: 'in_0' }),
    ]);
    this.captureHistory();
    this.fitDiagram();
    this.dynamicInputTimer = setInterval(() => {
      if (this.evaluator.advanceDynamicInputs(this.graph)) this.refreshEvaluations();
    }, 1000);
    this.changeDetector.detectChanges();
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    if (this.dynamicInputTimer !== undefined) clearInterval(this.dynamicInputTimer);
    this.graph.off();
    this.paper?.remove();
  }

  private refreshEvaluations(): void {
    this.evaluations = this.evaluator.evaluate(this.graph);
    this.updateValueDisplays();
    this.changeDetector.markForCheck();
  }

  private updateValueDisplays(): void {
    for (const element of this.graph.getElements()) {
      const view = this.paper.findViewByModel<dia.ElementView>(element);
      if (view) this.updateValueDisplay(view);
    }
  }

  private updateValueDisplay(view: dia.ElementView): void {
    const type = this.metadata(view.model).type;
    if (type !== 'CO' && type !== 'RAMP') return;
    const value = view.findNode('value');
    if (!value) return;
    const result = this.evaluations.get(view.model.id);
    const fullValue = this.formatSignal(result?.value);
    const text = this.formatOutput(result?.value, this.metadata(view.model).outputDecimalPlaces ?? DEFAULT_OUTPUT_DECIMAL_PLACES);
    // View-only text survives redraws without entering graph JSON, dirty checks or undo history.
    value.textContent = util.breakText(text, { width: Math.max(1, view.model.size().width - 24) }, {
      'font-family': value.getAttribute('font-family') ?? 'Segoe UI, sans-serif',
      'font-size': value.getAttribute('font-size') ?? '28',
      'font-weight': value.getAttribute('font-weight') ?? '800',
    }, { maxLineCount: 1, ellipsis: true });
    const title = view.findNode('valueTitle');
    if (title) title.textContent = result?.status === 'ready' ? fullValue : result?.message ?? fullValue;
  }

  get visibleBlocks(): BlockDefinition[] {
    const search = this.searchTerm.trim().toLowerCase();
    return this.blockDefinitions.filter(block =>
      (this.activeCategory === 'All blocks' || block.category === this.activeCategory)
      && `${block.type} ${block.title}`.toLowerCase().includes(search));
  }

  get isDirty(): boolean {
    return this.workspaceId === null
      || JSON.stringify(this.graph.toJSON()) !== this.savedSnapshots.get(this.workspaceId);
  }

  private isSupportedPort(view: dia.CellView, magnet: SVGElement, group: 'in' | 'out'): boolean {
    const portNode = this.magnetPort(magnet);
    const port = portNode?.getAttribute('port');
    return view.model.isElement() && port !== null
      && port !== undefined && view.el.contains(magnet)
      && portNode?.getAttribute('port-group') === group
      && view.model.getPort(port)?.group === group;
  }

  private magnetPort(magnet: SVGElement): Element | null {
    // Multi-node port markup stores the ID/group on its root, not on the invisible hit circle.
    return magnet.closest('[port][port-group]');
  }

  addBlock(type: BlockKind): void {
    const definition = this.blockDefinitions.find(block => block.type === type);
    if (!definition) {
      this.setStatus('Unknown function block type.', true);
      return;
    }
    const host = this.paperHost.nativeElement;
    const center = this.paper.clientToLocalPoint(
      host.getBoundingClientRect().left + host.clientWidth / 2,
      host.getBoundingClientRect().top + host.clientHeight / 2,
    );
    const offset = (this.blockCount % 4) * 20;
    const element = this.createBlock(definition,
      Math.max(20, Math.round((center.x - 75 + offset) / 10) * 10),
      Math.max(40, Math.round((center.y - 50 + offset) / 10) * 10));
    this.graph.addCell(element);
    this.selectElement(element);
    this.captureHistory();
    this.setStatus(`${definition.title} block added`);
  }

  private createBlock(definition: BlockDefinition, x: number, y: number): dia.Element {
    let instance: number;
    let name: string;
    do {
      instance = this.idCounter++;
      name = `${definition.type}_${String(instance).padStart(3, '0')}`;
    } while (this.graph.getCell(`${definition.type.toLowerCase()}_${instance}`)
      || this.graph.getElements().some(element => this.metadata(element).name === name));
    const element = new shapes.standard.Rectangle({
      id: `${definition.type.toLowerCase()}_${instance}`,
      position: { x, y },
      size: { width: 150, height: 100 },
      attrs: {
        body: { fill: definition.color, stroke: definition.accent, strokeWidth: 1.5, rx: 9, ry: 9 },
        label: { text: `${definition.type}\n${name}`, fill: '#1e293b', fontFamily: 'Segoe UI, sans-serif', fontSize: 11, fontWeight: 700, lineHeight: 18, pointerEvents: 'none' },
      },
      ports: {
        groups: {
          in: {
            position: 'left',
            label: { position: { name: 'left', args: { x: 10, y: 0 } } },
            attrs: {
              hitArea: { r: 14, magnet: 'passive', fill: 'transparent', stroke: 'none', pointerEvents: 'all' },
              circle: { r: 6, fill: '#fff', stroke: '#3478d4', strokeWidth: 2, pointerEvents: 'none' },
              text: { fill: '#526276', fontSize: 8, textAnchor: 'start', pointerEvents: 'none' },
            },
            markup: [{ tagName: 'circle', selector: 'hitArea' }, { tagName: 'circle', selector: 'circle' }, { tagName: 'title', selector: 'portTitle' }],
          },
          out: {
            position: 'right',
            label: { position: { name: 'right', args: { x: -10, y: 0 } } },
            attrs: {
              hitArea: { r: 14, magnet: true, fill: 'transparent', stroke: 'none', pointerEvents: 'all' },
              circle: { r: 6, fill: '#15966a', stroke: '#127553', strokeWidth: 2, pointerEvents: 'none' },
              text: { fill: '#526276', fontSize: 8, textAnchor: 'end', pointerEvents: 'none' },
            },
            markup: [{ tagName: 'circle', selector: 'hitArea' }, { tagName: 'circle', selector: 'circle' }, { tagName: 'title', selector: 'portTitle' }],
          },
        },
        items: [
          ...definition.inputs.map((port, index) => this.inputPort(`in_${index}`, INPUT_CONFIG[definition.type] ? inputName(index) : port)),
          ...definition.outputs.map((port, index) => ({ id: `out_${index}`, group: 'out', attrs: { text: { text: port }, portTitle: { text: `Output ${port} - drag to connect` } } })),
        ],
      },
    });
    if (definition.type === 'CO' || definition.type === 'RAMP') {
      element.set('markup', [
        { tagName: 'rect', selector: 'body' },
        { tagName: 'text', selector: 'label' },
        { tagName: 'text', selector: 'value' },
        { tagName: 'title', selector: 'valueTitle' },
      ]);
      element.attr({
        label: { y: 12, textVerticalAnchor: 'top', lineHeight: 14, textWrap: { width: -24, height: 32, ellipsis: true } },
        value: {
          text: 'Unavailable', x: 'calc(w / 2)', y: 'calc(0.68 * h)',
          textAnchor: 'middle', dominantBaseline: 'central',
          fontFamily: 'Segoe UI, sans-serif', fontSize: 28, fontWeight: 800, fill: '#127553', pointerEvents: 'none',
        },
      });
    }
    const meta: BlockMetadata = {
      name, type: definition.type, dataType: definition.category === 'Logic' || definition.type === 'DI' ? 'BOOL' : 'REAL',
      outputDecimalPlaces: DEFAULT_OUTPUT_DECIMAL_PLACES,
      ...(definition.type === 'DI' ? { sourceValue: false } : {}),
      ...(INPUT_CONFIG[definition.type] ? { ...INPUT_CONFIG[definition.type], currentInputCount: definition.inputs.length } : {}),
    };
    element.set('cfc', meta);
    return element;
  }

  private createLink(): dia.Link {
    return new shapes.standard.Link({
      z: -1,
      attrs: {
        wrapper: { strokeWidth: 16 },
        line: { stroke: '#718096', strokeWidth: 2.2, targetMarker: { type: 'path', d: 'M 9 -4 0 0 9 4 z' } },
      },
      router: { name: 'manhattan', args: { padding: 20 } },
      connector: { name: 'rounded', args: { radius: 7 } },
    });
  }

  private metadata(element: dia.Element): BlockMetadata {
    return element.get('cfc');
  }

  selectElement(element: dia.Element): void {
    this.clearSelection();
    this.selectedElement = element;
    const meta = this.metadata(element);
    this.selectedName = meta.name;
    this.selectedType = meta.type;
    this.selectedDataType = meta.dataType;
    highlighters.stroke.add(this.paper.requireView(element), 'body', 'selection', {
      // JointJS expands the total width/height; 20 leaves 10 units around each edge.
      padding: 20, rx: 12, ry: 12,
      attrs: { stroke: '#2c72c7', 'stroke-width': 2 },
    });
    ResizeHandle.resize = (target, width, height) => this.resizeBlock(target, width, height);
    ResizeHandle.done = () => this.captureHistory();
    this.paper.requireView(element).addTools(new dia.ToolsView({
      tools: [new ResizeHandle({
        padding: 0,
        handleAttributes: { cursor: 'nwse-resize', 'aria-label': 'Resize block' },
      })],
    }));
    this.setStatus(`${meta.name} selected`);
  }

  get selectedWidth(): number { return Math.round(this.selectedElement?.size().width ?? 0); }
  get selectedHeight(): number { return Math.round(this.selectedElement?.size().height ?? 0); }

  // Height cannot drop below what the current input ports need to stay separated.
  private minBlockHeight(element: dia.Element): number {
    const inputs = element.getPorts().filter(port => port.group === 'in').length;
    return Math.max(100, (inputs + 1) * PORT_SPACING);
  }

  resizeBlock(element: dia.Element, width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    element.resize(
      Math.min(MAX_BLOCK_WIDTH, Math.max(MIN_BLOCK_WIDTH, Math.round(width))),
      Math.min(MAX_BLOCK_HEIGHT, Math.max(this.minBlockHeight(element), Math.round(height))),
    );
    this.changeDetector.markForCheck();
  }

  updateSelectedSize(width: number, height: number): void {
    if (!this.selectedElement) return;
    this.resizeBlock(this.selectedElement, width, height);
    this.captureHistory();
    this.setStatus(`Block resized to ${this.selectedWidth} × ${this.selectedHeight}`);
  }

  scaleSelected(factor: number): void {
    if (!this.selectedElement) return;
    const { width, height } = this.selectedElement.size();
    this.updateSelectedSize(width * factor, height * factor);
  }

  selectLink(link: dia.Link): void {
    this.clearSelection();
    this.selectedLink = link;
    const view = this.paper.requireView<dia.LinkView>(link);
    highlighters.addClass.add(view, 'root', 'link-selection', { className: 'selected-link' });
    view.addTools(new dia.ToolsView({
      tools: [
        new linkTools.SourceArrowhead({ attributes: { d: 'M -9 0 a 9 9 0 1 0 18 0 a 9 9 0 1 0 -18 0', fill: '#2c72c7', stroke: '#fff', 'stroke-width': 2, cursor: 'move', 'aria-label': 'Reconnect source', class: 'source-arrowhead' } }),
        new linkTools.TargetArrowhead({ attributes: { d: 'M -9 0 a 9 9 0 1 0 18 0 a 9 9 0 1 0 -18 0', fill: '#2c72c7', stroke: '#fff', 'stroke-width': 2, cursor: 'move', 'aria-label': 'Reconnect target', class: 'target-arrowhead' } }),
      ],
    }));
    this.setStatus('Link selected. Drag an endpoint handle to reconnect, or press Delete to disconnect.');
  }

  clearSelection(): void {
    if (this.paper) {
      highlighters.stroke.removeAll(this.paper);
      highlighters.addClass.removeAll(this.paper);
      if (this.selectedLink) this.paper.findViewByModel(this.selectedLink)?.removeTools();
      if (this.selectedElement) this.paper.findViewByModel(this.selectedElement)?.removeTools();
    }
    this.selectedElement = null;
    this.selectedLink = null;
    this.selectedName = '';
    this.selectedType = '';
    this.selectedDataType = 'REAL';
    this.changeDetector.markForCheck();
  }

  updateSelectedName(value: string): void {
    if (!this.selectedElement) return;
    const name = value.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      this.setStatus('Use a block identifier starting with a letter or underscore, followed by letters, digits or underscores.', true);
      return;
    }
    if (this.graph.getElements().some(element => element !== this.selectedElement
      && this.metadata(element).name === name)) {
      this.setStatus('A block with this identifier already exists.', true);
      return;
    }
    const meta = this.metadata(this.selectedElement);
    this.selectedElement.set('cfc', { ...meta, name });
    this.selectedElement.attr('label/text', `${meta.type}\n${name}`);
    this.selectedName = name;
    this.captureHistory();
    this.setStatus('Block properties updated');
  }

  updateSelectedDataType(value: DataType): void {
    if (!this.selectedElement) return;
    if (!this.dataTypes.includes(value)) {
      this.setStatus('Unsupported signal data type.', true);
      return;
    }
    this.selectedElement.set('cfc', { ...this.metadata(this.selectedElement), dataType: value });
    this.selectedDataType = value;
    this.captureHistory();
    this.setStatus('Signal data type updated (metadata only)');
  }

  get selectedDefinition(): BlockDefinition | undefined {
    return this.blockDefinitions.find(block => block.type === this.selectedType);
  }

  get selectedInputs(): string[] { return this.portNames('in'); }
  get selectedOutputs(): string[] { return this.portNames('out'); }

  get selectedEvaluation(): BlockEvaluation | undefined {
    return this.selectedElement ? this.evaluations.get(this.selectedElement.id) : undefined;
  }

  get selectedIsLogic(): boolean { return !!this.selectedDefinition && isLogicBlock(this.selectedDefinition.type); }
  get selectedSourceValue(): SignalValue | undefined { return this.selectedElement ? this.metadata(this.selectedElement).sourceValue : undefined; }

  get selectedSignalInputs() {
    const element = this.selectedElement;
    if (!element) return [];
    const meta = this.metadata(element);
    return element.getPorts().filter(port => port.group === 'in').map(port => {
      const id = String(port.id);
      const connected = this.graph.getLinks().some(link => link.target().id === element.id && link.target().port === id);
      return { id, name: String(port.attrs?.['text']?.['text'] ?? id), connected, literal: meta.inputValues?.[id], value: this.selectedEvaluation?.inputs[id] };
    });
  }

  get selectedSignalOutputs() {
    return this.selectedElement?.getPorts().filter(port => port.group === 'out')
      .map(port => ({ id: String(port.id), name: String(port.attrs?.['text']?.['text'] ?? port.id), value: this.selectedEvaluation?.outputs[String(port.id)] })) ?? [];
  }

  formatSignal(value: SignalValue | undefined): string {
    return value === undefined ? 'Unavailable' : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);
  }

  readonly outputDecimalPlacesOptions = Array.from({ length: MAX_OUTPUT_DECIMAL_PLACES + 1 }, (_, index) => index);

  get selectedOutputDecimalPlaces(): number {
    return this.selectedElement ? this.metadata(this.selectedElement).outputDecimalPlaces ?? DEFAULT_OUTPUT_DECIMAL_PLACES : DEFAULT_OUTPUT_DECIMAL_PLACES;
  }

  formatOutput(value: SignalValue | undefined, decimalPlaces = this.selectedOutputDecimalPlaces): string {
    // Formatting is display-only: calculations, linked inputs and full-value tooltips retain precision.
    return typeof value === 'number' ? value.toFixed(decimalPlaces) : this.formatSignal(value);
  }

  updateOutputDecimalPlaces(value: number): void {
    if (!this.selectedElement) return;
    if (!isOutputDecimalPlaces(value)) {
      this.setStatus(`Output decimal places must be a whole number from 0 to ${MAX_OUTPUT_DECIMAL_PLACES}.`, true);
      return;
    }
    this.selectedElement.set('cfc', { ...this.metadata(this.selectedElement), outputDecimalPlaces: value });
    this.captureHistory();
    this.setStatus(`Numeric outputs now display ${value} decimal places`);
  }

  updateInputValue(portId: string, raw: string): void {
    const element = this.selectedElement;
    if (!element) return;
    if (element.getPort(portId)?.group !== 'in'
      || this.graph.getLinks().some(link => link.target().id === element.id && link.target().port === portId)) {
      this.setStatus('Only unconnected input ports can have an entered value.', true);
      return;
    }
    const meta = this.metadata(element);
    const inputValues = { ...meta.inputValues };
    if (!raw.trim()) {
      delete inputValues[portId];
    } else {
      const value = this.parseSignal(raw, isLogicBlock(meta.type));
      if (value === undefined) return;
      inputValues[portId] = value;
    }
    element.set('cfc', { ...meta, inputValues });
    this.captureHistory();
    this.setStatus('Input value updated; demo results recalculated');
  }

  updateSourceValue(raw: string): void {
    if (!this.selectedElement || (this.selectedType !== 'AI' && this.selectedType !== 'DI')) return;
    const meta = { ...this.metadata(this.selectedElement) };
    if (!raw.trim()) {
      delete meta.sourceValue;
    } else {
      const value = this.parseSignal(raw, meta.type === 'DI');
      if (value === undefined) return;
      meta.sourceValue = value;
    }
    this.selectedElement.set('cfc', meta);
    this.captureHistory();
    this.setStatus(`${meta.type === 'DI' ? 'Digital' : 'Analog'} input updated; demo results recalculated`);
  }

  private parseSignal(raw: string, logic: boolean): SignalValue | undefined {
    if (logic && (raw === 'true' || raw === 'false')) return raw === 'true';
    if (!logic && Number.isFinite(Number(raw))) return Number(raw);
    this.setStatus(logic ? 'Choose TRUE or FALSE for a logic input.' : 'Enter a finite numeric input value.', true);
    return undefined;
  }

  private portNames(group: 'in' | 'out'): string[] {
    return this.selectedElement?.getPorts().filter(port => port.group === group)
      .map(port => String(port.attrs?.['text']?.['text'] ?? port.id)) ?? [];
  }

  get inputConfiguration() {
    return this.selectedElement ? INPUT_CONFIG[this.metadata(this.selectedElement).type] : undefined;
  }

  get canAddInput(): boolean {
    const config = this.inputConfiguration;
    return !!config && (config.maxInputs === null || this.selectedInputs.length < config.maxInputs);
  }

  get canRemoveInput(): boolean {
    const config = this.inputConfiguration;
    return !!config && this.selectedInputs.length > config.minInputs;
  }

  private inputPort(id: string, name: string): dia.Element.Port {
    return { id, group: 'in', attrs: { text: { text: name }, portTitle: { text: `Input ${name}` } } };
  }

  addInput(): void {
    if (!this.selectedElement || !this.canAddInput) return;
    const element = this.selectedElement;
    const inputs = element.getPorts().filter(port => port.group === 'in');
    let index = inputs.length;
    while (element.hasPort(`in_${index}`)) index++;
    element.addPort(this.inputPort(`in_${index}`, inputName(inputs.length)));
    this.updateInputLayout(element, true);
    this.captureHistory();
    this.setStatus(`Input ${inputName(inputs.length)} added`);
  }

  removeInput(): void {
    if (!this.selectedElement || !this.canRemoveInput) return;
    const element = this.selectedElement;
    const port = element.getPorts().filter(item => item.group === 'in').at(-1)!;
    const links = this.graph.getConnectedLinks(element, { inbound: true }).filter(link => link.target().port === port.id);
    if (links.length && !confirm('Remove this input and its connected link? You can undo this action.')) return;
    links.forEach(link => link.remove());
    element.removePort(port.id!);
    const meta = this.metadata(element);
    if (meta.inputValues) {
      const inputValues = { ...meta.inputValues };
      delete inputValues[String(port.id)];
      element.set('cfc', { ...meta, inputValues });
    }
    this.updateInputLayout(element);
    this.captureHistory();
    this.setStatus('Last input removed');
  }

  private updateInputLayout(element: dia.Element, growing = false): void {
    const count = element.getPorts().filter(port => port.group === 'in').length;
    element.set('cfc', { ...this.metadata(element), ...this.inputConfiguration, currentInputCount: count });
    // JointJS distributes left-side ports evenly; keep at least 28px between their hit targets.
    // Keep a user-chosen height; only grow when the ports need more room.
    element.resize(element.size().width, Math.max(element.size().height, this.minBlockHeight(element)));
  }

  get selectedLinkSource(): string { return this.endpointDescription(this.selectedLink?.source()); }
  get selectedLinkTarget(): string { return this.endpointDescription(this.selectedLink?.target()); }
  get selectedLinkLabel(): string { return String(this.selectedLink?.label(0)?.attrs?.['text']?.['text'] ?? ''); }

  updateLinkLabel(value: string): void {
    if (!this.selectedLink) return;
    this.selectedLink.label(0, { attrs: { text: { text: value, fontSize: 11, fill: '#34445a' } } });
    this.captureHistory();
    this.setStatus('Link label updated');
  }

  private endpointDescription(end?: dia.Link.EndJSON): string {
    if (!end?.id) return 'Not connected';
    const element = this.graph.getCell(end.id);
    if (!element?.isElement()) return 'Not connected';
    const port = end.port ? element.getPort(end.port) : undefined;
    return `${this.metadata(element).name} / ${port?.attrs?.['text']?.['text'] ?? end.port}`;
  }

  deleteSelected(): void {
    const cell = this.selectedLink ?? this.selectedElement;
    if (!cell) return;
    const isLink = cell.isLink();
    this.clearSelection();
    cell.remove();
    this.captureHistory();
    this.setStatus(isLink ? 'Selected link disconnected; blocks kept' : 'Selected block and its connections deleted');
  }

  clearDiagram(): void {
    if (!this.blockCount && !this.linkCount) return;
    if (!confirm('Clear all blocks and connections? You can undo this action.')) return;
    this.clearSelection();
    this.graph.clear();
    this.captureHistory();
    this.setStatus('Workspace cleared');
  }

  zoomIn(): void { this.setZoom(Math.min(160, this.zoom + 10)); }
  zoomOut(): void { this.setZoom(Math.max(25, this.zoom - 10)); }
  resetZoom(): void {
    this.paper.translate(0, 0);
    this.setZoom(100);
  }

  private setZoom(value: number): void {
    this.zoom = value;
    this.paper.scale(value / 100);
    this.changeDetector.markForCheck();
  }

  fitDiagram(): void {
    const bounds = this.graph.getBBox();
    if (!bounds) {
      this.resetZoom();
      return;
    }
    const host = this.paperHost.nativeElement;
    const width = host.clientWidth || 900;
    const height = host.clientHeight || 600;
    const scale = Math.min(1, Math.max(0.25, Math.min(
      (width - 100) / bounds.width, (height - 120) / bounds.height)));
    this.setZoom(Math.floor(scale * 100));
    const actualScale = this.zoom / 100;
    this.paper.translate((width - bounds.width * actualScale) / 2 - bounds.x * actualScale,
      (height - bounds.height * actualScale) / 2 - bounds.y * actualScale);
  }

  saveDiagram(): void {
    if (this.workspaceId === null) {
      this.saveAsWorkspace();
      return;
    }
    this.saveWorkspace(this.workspaceName, this.workspaceId);
  }

  saveAsWorkspace(): void {
    this.workspaceDialogMode = 'save-as';
    this.workspaceNameDraft = this.workspaceName;
    this.dialogError = '';
    this.workspaceDialog.nativeElement.showModal();
  }

  confirmSaveAs(): void {
    if (this.saveWorkspace(this.workspaceNameDraft, null)) this.workspaceDialog.nativeElement.close();
  }

  private saveWorkspace(name: string, id: string | null): boolean {
    try {
      const record = this.workspaces.save(this.graph.toJSON(), name, id);
      this.workspaceId = record.id;
      this.workspaceName = record.name;
      this.savedSnapshots.set(record.id, JSON.stringify(record.graph));
      this.updateHistoryIdentity();
      this.setStatus(`Workspace "${record.name}" saved locally`);
      return true;
    } catch (error) {
      this.dialogError = this.errorMessage(error);
      this.setStatus(`Unable to save workspace: ${this.dialogError}`, true);
      return false;
    }
  }

  exportWorkspace(): void {
    let url: string | undefined;
    try {
      const serialized = this.workspaces.exportJson(this.graph.toJSON(), this.workspaceName, this.workspaceId);
      url = URL.createObjectURL(new Blob([serialized], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${this.workspaceName.replace(/[^A-Za-z0-9_-]/g, '_') || 'workspace'}.json`;
      anchor.click();
      this.setStatus('Workspace JSON exported');
    } catch (error) {
      this.setStatus(`Unable to export workspace: ${this.errorMessage(error)}`, true);
    } finally {
      if (url) {
        const downloadUrl = url;
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      }
    }
  }

  loadDiagram(): void {
    try {
      this.workspaceChoices = this.workspaces.list();
      this.workspaceChoice = this.workspaceChoices[0]?.id ?? '';
      this.workspaceDialogMode = 'open';
      this.dialogError = '';
      this.workspaceDialog.nativeElement.showModal();
    } catch (error) {
      this.setStatus(`Unable to list workspaces: ${this.errorMessage(error)}`, true);
    }
  }

  openWorkspace(id: string): void {
    try {
      const record = this.workspaces.get(id);
      if (!this.confirmReplacement()) return;
      this.replaceWorkspace(record, true);
      this.workspaceDialog.nativeElement.close();
      this.setStatus(`Workspace "${record.name}" opened`);
    } catch (error) {
      this.dialogError = this.errorMessage(error);
      this.setStatus(`Unable to open workspace: ${this.dialogError}`, true);
    }
  }

  async importWorkspaceFile(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const serialized = await file.text();
      this.importWorkspaceJson(serialized, file.name.replace(/\.json$/i, ''));
    } catch (error) {
      this.setStatus(`Unable to read workspace file: ${this.errorMessage(error)}`, true);
    } finally {
      input.value = '';
    }
  }

  importWorkspaceJson(serialized: string, fallbackName?: string): void {
    try {
      const record = this.workspaces.importJson(serialized, fallbackName);
      if (!this.confirmReplacement()) return;
      // An imported backup is a new unsaved workspace, never an overwrite of its exported ID.
      this.replaceWorkspace(record, false);
      this.workspaceDialog.nativeElement.close();
      this.setStatus(`Workspace "${record.name}" imported. Save to keep a local copy.`);
    } catch (error) {
      this.setStatus(`Unable to import workspace: ${this.errorMessage(error)}`, true);
    }
  }

  newWorkspace(): void {
    if (!confirm('Start a new workspace? The current canvas will be cleared. You can undo this action.')) return;
    this.clearSelection();
    this.graph.clear();
    this.workspaceId = null;
    this.workspaceName = 'Untitled workspace';
    this.captureHistory();
    this.resetZoom();
    this.setStatus('New workspace created');
  }

  private confirmReplacement(): boolean {
    return !this.isDirty || confirm('Replace the current unsaved workspace? You can undo this action.');
  }

  private replaceWorkspace(record: WorkspaceRecord, locallySaved: boolean): void {
    const previous = this.graph.toJSON();
    this.clearSelection();
    try {
      this.graph.fromJSON(record.graph);
    } catch (error) {
      this.graph.fromJSON(previous);
      throw error;
    }
    this.workspaceId = locallySaved ? record.id : null;
    this.workspaceName = record.name;
    if (locallySaved) this.savedSnapshots.set(record.id, JSON.stringify(this.graph.toJSON()));
    this.captureHistory();
    this.fitDiagram();
  }

  private updateHistoryIdentity(): void {
    if (this.historyIndex >= 0) {
      this.history[this.historyIndex] = {
        graph: this.graph.toJSON(), workspaceId: this.workspaceId, workspaceName: this.workspaceName,
      };
    }
  }

  private captureHistory(): void {
    // Invalid drops are reverted by JointJS; do not record transient, unpinned endpoints.
    if (this.graph.getLinks().some(link => !link.source().id || !link.target().id)) return;
    const snapshot: HistoryEntry = {
      graph: this.graph.toJSON(), workspaceId: this.workspaceId, workspaceName: this.workspaceName,
    };
    if (JSON.stringify(this.history[this.historyIndex]) === JSON.stringify(snapshot)) return;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push(snapshot);
    if (this.history.length > 50) this.history.shift();
    this.historyIndex = this.history.length - 1;
    this.changeDetector.markForCheck();
  }

  undo(): void {
    if (!this.canUndo) return;
    this.historyIndex--;
    this.restoreHistory();
  }

  redo(): void {
    if (!this.canRedo) return;
    this.historyIndex++;
    this.restoreHistory();
  }

  private restoreHistory(): void {
    this.clearSelection();
    const snapshot = this.history[this.historyIndex];
    this.graph.fromJSON(snapshot.graph);
    this.workspaceId = snapshot.workspaceId;
    this.workspaceName = snapshot.workspaceName;
    this.setStatus('Diagram history restored');
  }

  get canUndo(): boolean { return this.historyIndex > 0; }
  get canRedo(): boolean { return this.historyIndex < this.history.length - 1; }

  private setStatus(message: string, error = false): void {
    this.statusMessage = message;
    this.hasError = error;
    this.changeDetector.markForCheck();
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (this.workspaceDialog.nativeElement.open) return;
    const target = event.target;
    if (target instanceof HTMLElement
      && (target.closest('input, textarea, select, [contenteditable="true"]'))) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.redo(); else this.undo();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.saveDiagram();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.deleteSelected();
    } else if (event.key === 'Escape') {
      this.clearSelection();
    } else if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      this.searchInput.nativeElement.focus();
    }
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.isDirty) return;
    event.preventDefault();
    event.returnValue = '';
  }
}
