import {
  AfterViewInit,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { dia, shapes } from '@joint/core';

type BlockKind = 'ADD' | 'SUB' | 'MUL' | 'DIV' | 'AND' | 'OR' | 'NOT' | 'PID' | 'AI' | 'AO';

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

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss'
})
export class AppComponent implements AfterViewInit, OnDestroy {
  @ViewChild('paperHost', { static: true }) paperHost!: ElementRef<HTMLDivElement>;

  graph!: dia.Graph;
  paper!: dia.Paper;
  selectedElement: dia.Element | null = null;
  selectedName = '';
  selectedType = '';
  selectedDataType = 'REAL';
  zoom = 100;
  blockCount = 0;
  linkCount = 0;
  activeCategory = 'All blocks';
  searchTerm = '';
  statusMessage = 'All changes are local to this demo';
  private resizeObserver?: ResizeObserver;
  private idCounter = 1;
  private history: object[] = [];
  private historyIndex = -1;
  private restoring = false;

  readonly categories = ['All blocks', 'Arithmetic', 'Logic', 'Control', 'I/O'];
  readonly blockDefinitions: BlockDefinition[] = [
    { type: 'ADD', title: 'Addition', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Adds two input values.' },
    { type: 'SUB', title: 'Subtraction', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Subtracts the second input from the first.' },
    { type: 'MUL', title: 'Multiply', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Multiplies two input values.' },
    { type: 'DIV', title: 'Division', category: 'Arithmetic', color: '#E8F1FF', accent: '#3478D4', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'Divides the first input by the second.' },
    { type: 'AND', title: 'Logical AND', category: 'Logic', color: '#E8F8F1', accent: '#15966A', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'TRUE when both inputs are TRUE.' },
    { type: 'OR', title: 'Logical OR', category: 'Logic', color: '#E8F8F1', accent: '#15966A', inputs: ['IN1', 'IN2'], outputs: ['OUT'], description: 'TRUE when either input is TRUE.' },
    { type: 'NOT', title: 'Logical NOT', category: 'Logic', color: '#E8F8F1', accent: '#15966A', inputs: ['IN'], outputs: ['OUT'], description: 'Inverts a Boolean input.' },
    { type: 'PID', title: 'PID Controller', category: 'Control', color: '#FFF4E3', accent: '#C47A18', inputs: ['PV', 'SP', 'MAN'], outputs: ['OUT'], description: 'Proportional-integral-derivative controller.' },
    { type: 'AI', title: 'Analog Input', category: 'I/O', color: '#F3ECFF', accent: '#8054C7', inputs: [], outputs: ['VALUE'], description: 'Represents an analog input signal.' },
    { type: 'AO', title: 'Analog Output', category: 'I/O', color: '#F3ECFF', accent: '#8054C7', inputs: ['VALUE'], outputs: [], description: 'Represents an analog output signal.' }
  ];

  constructor(private zone: NgZone) {}

  ngAfterViewInit(): void {
    this.graph = new dia.Graph({}, { cellNamespace: shapes });
    this.paper = new dia.Paper({
      el: this.paperHost.nativeElement,
      model: this.graph,
      width: this.paperHost.nativeElement.clientWidth || 900,
      height: this.paperHost.nativeElement.clientHeight || 600,
      gridSize: 10,
      drawGrid: { name: 'mesh', args: { color: '#e6edf5', thickness: 1 } },
      background: { color: '#fbfcfe' },
      async: true,
      sorting: dia.Paper.sorting.APPROX,
      interactive: { elementMove: true, linkMove: false, labelMove: false },
      defaultLink: () => this.createLink(),
      linkPinning: false,
      validateConnection: (sourceView, sourceMagnet, targetView, targetMagnet) => {
        if (!sourceMagnet || !targetMagnet) return false;
        return sourceMagnet.getAttribute('port-group') === 'out'
          && targetMagnet.getAttribute('port-group') === 'in'
          && sourceView !== targetView;
      }
    });

    this.paper.on('element:pointerclick', (view: dia.ElementView) => {
      this.zone.run(() => this.selectElement(view.model));
    });
    this.paper.on('blank:pointerclick', () => this.zone.run(() => this.clearSelection()));
    this.graph.on('add remove change:source change:target', () => {
      this.zone.run(() => {
        this.updateCounts();
        this.captureHistory();
      });
    });

    this.resizeObserver = new ResizeObserver(() => {
      this.paper?.setDimensions(this.paperHost.nativeElement.clientWidth, this.paperHost.nativeElement.clientHeight);
    });
    this.resizeObserver.observe(this.paperHost.nativeElement);

    this.loadSampleDiagram();
    this.updateCounts();
    this.captureHistory();
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.paper?.remove();
  }

  get visibleBlocks(): BlockDefinition[] {
    return this.blockDefinitions.filter(block =>
      (this.activeCategory === 'All blocks' || block.category === this.activeCategory)
      && `${block.type} ${block.title}`.toLowerCase().includes(this.searchTerm.toLowerCase())
    );
  }

  addBlock(type: BlockKind): void {
    const definition = this.blockDefinitions.find(item => item.type === type);
    if (!definition) return;
    const index = this.graph.getElements().length;
    const element = this.createBlock(definition, 120 + (index % 3) * 190, 110 + Math.floor(index / 3) * 140);
    this.graph.addCell(element);
    this.selectElement(element);
    this.statusMessage = `${definition.title} block added`;
  }

  private createBlock(definition: BlockDefinition, x: number, y: number): dia.Element {
    const instance = this.idCounter++;
    const element = new shapes.standard.Rectangle({
      id: `${definition.type.toLowerCase()}_${instance}`,
      position: { x, y },
      size: { width: 150, height: 86 },
      attrs: {
        body: { fill: definition.color, stroke: definition.accent, strokeWidth: 1.5, rx: 9, ry: 9 },
        label: { text: `${definition.type}\n${definition.title}`, fill: '#1E293B', fontSize: 11, fontWeight: 700 }
      },
      ports: {
        groups: {
          in: {
            position: { name: 'left' },
            attrs: { circle: { r: 5, magnet: 'passive', fill: '#fff', stroke: '#3478D4', strokeWidth: 2 } },
            markup: [{ tagName: 'circle', selector: 'circle' }]
          },
          out: {
            position: { name: 'right' },
            attrs: { circle: { r: 5, magnet: true, fill: '#fff', stroke: '#15966A', strokeWidth: 2 } },
            markup: [{ tagName: 'circle', selector: 'circle' }]
          }
        },
        items: [
          ...definition.inputs.map((port, index) => ({ id: `in_${index}`, group: 'in', attrs: { circle: { portLabel: port } } })),
          ...definition.outputs.map((port, index) => ({ id: `out_${index}`, group: 'out', attrs: { circle: { portLabel: port } } }))
        ]
      }
    });
    element.set('cfc', {
      name: `${definition.type}_${String(instance).padStart(3, '0')}`,
      type: definition.type,
      title: definition.title,
      category: definition.category,
      dataType: definition.category === 'Logic' ? 'BOOL' : 'REAL',
      description: definition.description,
      inputs: definition.inputs,
      outputs: definition.outputs
    });
    return element;
  }

  private createLink(): dia.Link {
    return new shapes.standard.Link({
      attrs: {
        line: {
          stroke: '#718096',
          strokeWidth: 2.2,
          targetMarker: { type: 'path', d: 'M 9 -4 0 0 9 4 z' }
        }
      },
      router: { name: 'manhattan', args: { padding: 16 } },
      connector: { name: 'rounded', args: { radius: 7 } }
    });
  }

  selectElement(element: dia.Element): void {
    this.selectedElement = element;
    const meta = this.getMetadata(element);
    this.selectedName = meta.name ?? String(element.id);
    this.selectedType = meta.type ?? 'Function block';
    this.selectedDataType = meta.dataType ?? 'REAL';
    this.statusMessage = `${this.selectedName} selected`;
  }

  updateSelectedName(value: string): void {
    if (!this.selectedElement) return;
    this.selectedName = value;
    const meta = this.getMetadata(this.selectedElement);
    this.selectedElement.set('cfc', { ...meta, name: value });
    this.statusMessage = 'Block properties updated';
  }

  updateSelectedDataType(value: string): void {
    if (!this.selectedElement) return;
    this.selectedDataType = value;
    const meta = this.getMetadata(this.selectedElement);
    this.selectedElement.set('cfc', { ...meta, dataType: value });
    this.statusMessage = 'Data type updated (demo metadata)';
  }

  private getMetadata(element: dia.Element): Record<string, any> {
    return (element.get('cfc') ?? {}) as Record<string, any>;
  }

  clearSelection(): void {
    this.selectedElement = null;
    this.selectedName = '';
    this.selectedType = '';
    this.selectedDataType = 'REAL';
  }

  deleteSelected(): void {
    if (!this.selectedElement) return;
    this.selectedElement.remove();
    this.clearSelection();
    this.statusMessage = 'Selected block deleted';
  }

  zoomIn(): void { this.setZoom(Math.min(160, this.zoom + 10)); }
  zoomOut(): void { this.setZoom(Math.max(50, this.zoom - 10)); }
  resetZoom(): void { this.setZoom(100); }
  private setZoom(value: number): void {
    this.zoom = value;
    this.paper?.scale(value / 100);
  }

  saveDiagram(): void {
    const json = this.graph.toJSON();
    localStorage.setItem('jointjs-cfc-studio', JSON.stringify(json));
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'cfc-studio-diagram.json';
    anchor.click();
    URL.revokeObjectURL(url);
    this.statusMessage = 'Diagram saved to browser storage and downloaded';
  }

  loadDiagram(): void {
    const saved = localStorage.getItem('jointjs-cfc-studio');
    if (!saved) {
      this.statusMessage = 'No saved diagram found in this browser';
      return;
    }
    try {
      this.restoring = true;
      this.graph.fromJSON(JSON.parse(saved));
      this.clearSelection();
      this.updateCounts();
      this.statusMessage = 'Saved diagram loaded';
    } catch {
      this.statusMessage = 'Unable to load saved diagram';
    } finally {
      this.restoring = false;
    }
  }

  clearDiagram(): void {
    this.graph.clear();
    this.clearSelection();
    this.statusMessage = 'Workspace cleared';
  }

  private loadSampleDiagram(): void {
    const add = this.createBlock(this.blockDefinitions[0], 90, 155);
    const pid = this.createBlock(this.blockDefinitions[7], 350, 155);
    const output = this.createBlock(this.blockDefinitions[9], 620, 155);
    this.graph.addCells([add, pid, output]);
    const first = this.createLink();
    first.source({ id: add.id, port: 'out_0' });
    first.target({ id: pid.id, port: 'in_0' });
    const second = this.createLink();
    second.source({ id: pid.id, port: 'out_0' });
    second.target({ id: output.id, port: 'in_0' });
    this.graph.addCells([first, second]);
  }

  private updateCounts(): void {
    if (!this.graph) return;
    this.blockCount = this.graph.getElements().length;
    this.linkCount = this.graph.getLinks().length;
  }

  private captureHistory(): void {
    if (!this.graph || this.restoring) return;
    const snapshot = this.graph.toJSON();
    const serialized = JSON.stringify(snapshot);
    if (this.historyIndex >= 0 && JSON.stringify(this.history[this.historyIndex]) === serialized) return;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push(snapshot);
    if (this.history.length > 30) this.history.shift();
    this.historyIndex = this.history.length - 1;
  }

  undo(): void {
    if (this.historyIndex <= 0) return;
    this.historyIndex--;
    this.restoreHistory();
  }

  redo(): void {
    if (this.historyIndex >= this.history.length - 1) return;
    this.historyIndex++;
    this.restoreHistory();
  }

  private restoreHistory(): void {
    this.restoring = true;
    this.graph.fromJSON(this.history[this.historyIndex] as any);
    this.restoring = false;
    this.clearSelection();
    this.updateCounts();
    this.statusMessage = 'Diagram history restored';
  }

  get canUndo(): boolean { return this.historyIndex > 0; }
  get canRedo(): boolean { return this.historyIndex < this.history.length - 1; }

  get selectedInputs(): string[] {
    return this.selectedElement ? (this.getMetadata(this.selectedElement).inputs ?? []) : [];
  }

  get selectedOutputs(): string[] {
    return this.selectedElement ? (this.getMetadata(this.selectedElement).outputs ?? []) : [];
  }

  trackByType(_index: number, item: BlockDefinition): string { return item.type; }
}
