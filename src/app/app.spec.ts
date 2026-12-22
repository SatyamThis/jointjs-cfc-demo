import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { dia, shapes } from '@joint/core';
import { App } from './app';
import { WorkspaceService } from './workspace.service';
import { EvaluationService } from './evaluation.service';

describe('CFC Studio', () => {
  let fixture: ComponentFixture<App>;
  let app: App;
  let saved: string | null;

  beforeEach(async () => {
    saved = null;
    spyOn(Storage.prototype, 'getItem').and.callFake(() => saved);
    spyOn(Storage.prototype, 'setItem').and.callFake((_key, value) => { saved = value; });
    spyOn(window, 'confirm').and.returnValue(true);
    spyOn(HTMLAnchorElement.prototype, 'click');
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    fixture = TestBed.createComponent(App);
    app = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders the sample flow with connected, named ports', () => {
    expect(fixture.nativeElement.querySelector('h1').textContent).toContain('Control Logic');
    expect(app.graph.getElements().map(element => element.get('cfc').type)).toEqual(['ADD', 'PID', 'AO']);
    expect(app.linkCount).toBe(2);
    expect(app.canUndo).toBeFalse();
    for (const link of app.graph.getLinks()) {
      expect(link.source().port).toBe('out_0');
      expect(link.target().port).toBe('in_0');
    }
    expect(fixture.nativeElement.querySelectorAll('.joint-port-label').length).toBeGreaterThan(0);
  });

  it('combines category and case-insensitive search filters', () => {
    app.activeCategory = 'Logic';
    app.searchTerm = '  not  ';
    fixture.detectChanges();
    expect(app.visibleBlocks.map(block => block.type)).toEqual(['NOT']);
    const buttons: NodeListOf<HTMLButtonElement> = fixture.nativeElement.querySelectorAll('.library-block');
    expect(buttons.length).toBe(1);
    buttons[0].click();
    expect(app.blockCount).toBe(4);
    expect(app.selectedType).toBe('NOT');
    expect(app.selectedDataType).toBe('BOOL');
    app.searchTerm = 'missing';
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No matching blocks found.');
  });

  it('resizes the JointJS paper when its canvas container changes size', async () => {
    const container = app.canvasContainer.nativeElement;
    container.style.flex = 'none';
    container.style.width = '420px';
    container.style.height = '340px';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(app.paperHost.nativeElement.clientWidth).toBe(container.clientWidth);
    expect(app.paperHost.nativeElement.clientHeight).toBe(container.clientHeight);
  });

  it('undoes adding and deleting blocks together with their attached links', () => {
    app.selectElement(app.graph.getElements()[1]);
    app.deleteSelected();
    expect(app.blockCount).toBe(2);
    expect(app.linkCount).toBe(0);
    expect(app.selectedElement).toBeNull();
    app.undo();
    expect(app.blockCount).toBe(3);
    expect(app.linkCount).toBe(2);
    app.redo();
    expect(app.blockCount).toBe(2);
    app.addBlock('AI');
    expect(app.canRedo).toBeFalse();
    app.undo();
    expect(app.blockCount).toBe(2);
  });

  it('records a drag as one undoable action', () => {
    const element = app.graph.getElements()[0];
    const initial = element.position();
    element.position(140, 230);
    element.position(180, 260);
    app.paper.trigger('element:pointerup', app.paper.findViewByModel(element));
    app.undo();
    expect(app.graph.getCell(element.id).position()).toEqual(initial);
    expect(app.canUndo).toBeFalse();
    app.redo();
    expect(app.graph.getCell(element.id).position()).toEqual(jasmine.objectContaining({ x: 180, y: 260 }));
  });

  it('resizes the selected block within limits, keeps ports and undoes it', () => {
    const element = app.graph.getElements()[0];
    app.selectElement(element);
    const before = element.size();
    app.updateSelectedSize(240, 160);
    expect(element.size()).toEqual({ width: 240, height: 160 });
    app.updateSelectedSize(10, 10);
    expect(element.size().width).toBe(120);
    expect(element.size().height).toBeGreaterThanOrEqual(100);
    app.updateSelectedSize(9999, 9999);
    expect(element.size()).toEqual({ width: 400, height: 400 });
    app.undo();
    app.undo();
    app.undo();
    expect((app.graph.getCell(element.id) as dia.Element).size()).toEqual(before);
  });

  it('only connects outputs to free inputs on a different block', () => {
    const [add, pid] = app.graph.getElements().map(element =>
      app.paper.requireView<dia.ElementView>(element));
    const linkView = app.paper.requireView<dia.LinkView>(app.graph.getLinks()[1]);
    const output = add.el.querySelector<SVGElement>('[port="out_0"] [joint-selector="hitArea"]')!;
    const freeInput = pid.el.querySelector<SVGElement>('[port="in_1"] [joint-selector="hitArea"]')!;
    const occupiedInput = pid.el.querySelector<SVGElement>('[port="in_0"] [joint-selector="hitArea"]')!;
    const otherOutput = pid.el.querySelector<SVGElement>('[port="out_0"] [joint-selector="hitArea"]')!;
    const selfInput = add.el.querySelector<SVGElement>('[port="in_0"] [joint-selector="hitArea"]')!;
    const validate = app.paper.options.validateConnection!;
    expect(validate(add, output, pid, freeInput, 'target', linkView)).toBeTrue();
    expect(validate(add, output, pid, occupiedInput, 'target', linkView)).toBeFalse();
    expect(validate(add, output, pid, otherOutput, 'target', linkView)).toBeFalse();
    expect(validate(add, output, add, selfInput, 'target', linkView)).toBeFalse();
  });

  it('updates canvas identifiers and undoes name and data-type edits', () => {
    const element = app.graph.getElements()[0];
    app.selectElement(element);
    app.updateSelectedName('Process_Sum');
    expect(element.attr('label/text')).toBe('ADD\nProcess_Sum');
    app.updateSelectedDataType('INT');
    app.undo();
    expect(app.graph.getCell(element.id).get('cfc')).toEqual(jasmine.objectContaining({ name: 'Process_Sum', dataType: 'REAL' }));
    app.undo();
    expect(app.graph.getCell(element.id).attr('label/text')).toBe('ADD\nADD_001');
  });

  it('rejects invalid and duplicate identifiers without modifying the graph', () => {
    const element = app.graph.getElements()[0];
    app.selectElement(element);
    const before = app.graph.toJSON();
    app.updateSelectedName('');
    expect(app.hasError).toBeTrue();
    app.updateSelectedName('PID_002');
    expect(app.statusMessage).toContain('already exists');
    expect(app.graph.toJSON()).toEqual(before);
    expect(app.canUndo).toBeFalse();
  });

  it('saves, reloads and undoes a load without reusing imported IDs', () => {
    app.addBlock('ADD');
    const importedId = app.selectedElement!.id;
    app.saveAsWorkspace();
    app.workspaceNameDraft = 'Process workspace';
    app.confirmSaveAs();
    const workspaceId = app.workspaceId!;
    expect(saved).not.toBeNull();
    expect(app.isDirty).toBeFalse();
    app.deleteSelected();
    expect(app.isDirty).toBeTrue();
    app.openWorkspace(workspaceId);
    expect(app.graph.getCell(importedId)).toBeDefined();
    expect(app.blockCount).toBe(4);
    expect(app.isDirty).toBeFalse();
    app.undo();
    expect(app.graph.getCell(importedId)).toBeUndefined();
    app.redo();
    app.addBlock('ADD');
    expect(app.selectedElement!.id).not.toBe(importedId);
    expect(new Set(app.graph.getElements().map(element => element.id)).size).toBe(5);
  });

  it('preserves the current graph when saved JSON is malformed or has invalid links', () => {
    const before = app.graph.toJSON();
    saved = '{broken';
    app.importWorkspaceJson(saved);
    expect(app.hasError).toBeTrue();
    expect(app.graph.toJSON()).toEqual(before);
    const invalid = app.graph.toJSON();
    const link = invalid.cells.find(cell => cell.type === 'standard.Link')!;
    link['target'] = { id: 'ao_3', port: 'out_0' };
    saved = JSON.stringify(invalid);
    app.importWorkspaceJson(saved);
    expect(app.statusMessage).toContain('output to a free input');
    expect(app.graph.toJSON()).toEqual(before);
    expect(app.canUndo).toBeFalse();
  });

  it('reports storage errors without reporting a successful save', () => {
    (Storage.prototype.setItem as jasmine.Spy).and.throwError('Storage is full');
    app.saveAsWorkspace();
    app.confirmSaveAs();
    expect(app.hasError).toBeTrue();
    expect(app.statusMessage).toContain('Storage is full');
    expect(app.isDirty).toBeTrue();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('honors canceled clear and restores a confirmed clear in one undo', () => {
    (window.confirm as jasmine.Spy).and.returnValue(false);
    app.clearDiagram();
    expect(app.blockCount).toBe(3);
    (window.confirm as jasmine.Spy).and.returnValue(true);
    app.clearDiagram();
    expect(app.blockCount).toBe(0);
    expect(app.linkCount).toBe(0);
    app.undo();
    expect(app.blockCount).toBe(3);
    expect(app.linkCount).toBe(2);
    expect(app.canUndo).toBeFalse();
  });

  it('does not intercept editing shortcuts in inspector inputs', () => {
    app.selectElement(app.graph.getElements()[0]);
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('#blockName');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(app.blockCount).toBe(3);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(app.blockCount).toBe(2);
  });

  it('selects and deletes links without deleting blocks, with undo and endpoint tools', () => {
    const link = app.graph.getLinks()[0];
    app.selectLink(link);
    fixture.detectChanges();
    expect(app.paper.requireView(link).el.classList.contains('selected-link')).toBeTrue();
    expect(fixture.nativeElement.querySelector('.source-arrowhead')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('ADD_001 / OUT');
    app.updateLinkLabel('Process signal');
    expect(app.selectedLinkLabel).toBe('Process signal');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    expect(app.selectedLink).toBeNull();
    expect(app.blockCount).toBe(3);
    expect(app.linkCount).toBe(1);
    app.undo();
    expect(app.linkCount).toBe(2);
    expect(app.graph.getLinks().find(item => item.id === link.id)!.label(0).attrs?.['text']?.['text']).toBe('Process signal');
  });

  it('validates reconnection of either endpoint and rejects unsupported magnets', () => {
    app.addBlock('AI');
    const input = app.paper.requireView<dia.ElementView>(app.graph.getCell('pid_2'));
    const output = app.paper.requireView<dia.ElementView>(app.selectedElement!);
    const link = app.paper.requireView<dia.LinkView>(app.graph.getLinks()[0]);
    const source = output.el.querySelector<SVGElement>('[joint-selector="hitArea"]')!;
    const target = input.el.querySelector<SVGElement>('[port="in_0"]')!;
    expect(app.paper.options.validateConnection!(output, source, input, target, 'source', link)).toBeTrue();
    const fake = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    fake.setAttribute('port', 'missing');
    fake.setAttribute('port-group', 'in');
    expect(app.paper.options.validateConnection!(output, source, input, fake, 'target', link)).toBeFalse();
  });

  it('adds and removes dynamic inputs in place without disrupting existing links', () => {
    const element = app.graph.getElements()[0];
    const initialPosition = element.position();
    const initialLinks = app.graph.getLinks().map(link => link.toJSON());
    app.selectElement(element);
    expect(app.selectedInputs).toEqual(['A', 'B']);
    expect(app.canRemoveInput).toBeFalse();
    app.addInput();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.right-panel .input-actions')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.studio-main').children.length).toBe(3);
    expect(app.selectedInputs).toEqual(['A', 'B', 'C']);
    expect(app.selectedElement).toBe(element);
    expect(element.position()).toEqual(initialPosition);
    expect(element.size().height).toBe(112);
    expect(element.get('cfc')).toEqual(jasmine.objectContaining({ minInputs: 2, maxInputs: null, currentInputCount: 3 }));
    expect(app.graph.getLinks().map(link => link.toJSON())).toEqual(initialLinks);
    app.removeInput();
    expect(app.selectedInputs).toEqual(['A', 'B']);
    expect(element.hasPort('in_2')).toBeFalse();
    app.undo();
    expect(app.graph.getElements().find(item => item.id === element.id)!.hasPort('in_2')).toBeTrue();
  });

  it('confirms removing a connected extra input and preserves other connections', () => {
    app.selectElement(app.graph.getElements()[0]);
    app.addInput();
    const element = app.selectedElement!;
    const link = new shapes.standard.Link({
      source: { id: 'pid_2', port: 'out_0' },
      target: { id: element.id, port: 'in_2' },
    });
    app.graph.addCell(link);
    app.paper.trigger('link:pointerup');
    (window.confirm as jasmine.Spy).and.returnValue(false);
    app.removeInput();
    expect(app.linkCount).toBe(3);
    expect(element.hasPort('in_2')).toBeTrue();
    (window.confirm as jasmine.Spy).and.returnValue(true);
    app.removeInput();
    expect(app.linkCount).toBe(2);
    expect(app.blockCount).toBe(3);
    app.undo();
    expect(app.linkCount).toBe(3);
    expect(app.graph.getElements().find(item => item.id === element.id)!.hasPort('in_2')).toBeTrue();
  });

  it('supports dynamic inputs for all configured library types and not fixed-input types', () => {
    for (const kind of ['MUL', 'AND', 'OR', 'MIN', 'MAX'] as const) {
      app.addBlock(kind);
      app.addInput();
      expect(app.selectedInputs).toEqual(['A', 'B', 'C']);
    }
    app.addBlock('PID');
    expect(app.inputConfiguration).toBeUndefined();
    app.addInput();
    expect(app.selectedInputs).toEqual(['PV', 'SP', 'MAN']);
  });

  it('does not shrink a taller imported block when adding another input', () => {
    const element = app.graph.getElements()[0];
    element.resize(180, 200);
    app.selectElement(element);
    app.addInput();
    expect(element.size()).toEqual(jasmine.objectContaining({ width: 180, height: 200 }));
    expect(app.selectedInputs).toEqual(['A', 'B', 'C']);
  });

  it('saves updates under the current ID and Save As creates a separate named workspace', () => {
    app.saveAsWorkspace();
    app.workspaceNameDraft = 'First';
    app.confirmSaveAs();
    const firstId = app.workspaceId;
    app.addBlock('AI');
    app.saveDiagram();
    expect(app.workspaceId).toBe(firstId);
    expect(TestBed.inject(WorkspaceService).list().length).toBe(1);
    app.saveAsWorkspace();
    app.workspaceNameDraft = 'Second';
    app.confirmSaveAs();
    expect(app.workspaceId).not.toBe(firstId);
    expect(TestBed.inject(WorkspaceService).list().map(record => record.name).sort()).toEqual(['First', 'Second']);
  });

  it('restores the exact full graph from an exported workspace, including dynamic ports and labels', () => {
    app.selectElement(app.graph.getElements()[0]);
    app.addInput();
    app.selectedElement!.position(110, 240);
    app.selectedElement!.resize(180, 160);
    app.selectedElement!.set('customProperties', { gain: 3.5 });
    const link = app.graph.getLinks()[0];
    link.labels([{ position: 0.6, attrs: { text: { text: 'Control value' }, rect: { fill: '#fff' } } }]);
    link.vertices([{ x: 280, y: 300 }]);
    const before = app.graph.toJSON();
    const serialized = TestBed.inject(WorkspaceService).exportJson(before, 'Round trip', null);
    app.clearDiagram();
    app.importWorkspaceJson(serialized);
    expect(app.hasError).toBeFalse();
    expect(app.graph.toJSON()).toEqual(before);
    expect(app.selectedElement).toBeNull();
    expect(app.selectedLink).toBeNull();
    expect(app.workspaceName).toBe('Round trip');
    expect(app.isDirty).toBeTrue();
  });

  it('cancels opening or importing when the user declines replacing unsaved work', () => {
    app.saveAsWorkspace();
    app.confirmSaveAs();
    const id = app.workspaceId!;
    const serialized = TestBed.inject(WorkspaceService).exportJson(app.graph.toJSON(), 'Backup', id);
    app.addBlock('AI');
    const before = app.graph.toJSON();
    (window.confirm as jasmine.Spy).and.returnValue(false);
    app.openWorkspace(id);
    expect(app.graph.toJSON()).toEqual(before);
    app.importWorkspaceJson(serialized);
    expect(app.graph.toJSON()).toEqual(before);
    expect(app.workspaceId).toBe(id);
  });

  it('reopens saved workspaces after recreating the app and service', () => {
    app.saveAsWorkspace();
    app.workspaceNameDraft = 'Persistent';
    app.confirmSaveAs();
    const before = app.graph.toJSON();
    const id = app.workspaceId!;
    fixture.destroy();
    const restored = TestBed.createComponent(App);
    restored.detectChanges();
    restored.componentInstance.openWorkspace(id);
    expect(restored.componentInstance.graph.toJSON()).toEqual(before);
    expect(restored.componentInstance.workspaceName).toBe('Persistent');
    expect(restored.componentInstance.isDirty).toBeFalse();
    restored.destroy();
  });

  it('imports a JSON file through the file input and reports a malformed file', async () => {
    const json = TestBed.inject(WorkspaceService).exportJson(app.graph.toJSON(), 'File workspace', null);
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type="file"]');
    const files = new DataTransfer();
    files.items.add(new File([json], 'workspace.json', { type: 'application/json' }));
    input.files = files.files;
    const handler = spyOn(app, 'importWorkspaceFile').and.callThrough();
    input.dispatchEvent(new Event('change'));
    await handler.calls.mostRecent().returnValue;
    await fixture.whenStable();
    expect(app.workspaceName).toBe('File workspace');
    expect(input.value).toBe('');
    files.items.clear();
    files.items.add(new File(['{bad'], 'bad.json', { type: 'application/json' }));
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
    await handler.calls.mostRecent().returnValue;
    await fixture.whenStable();
    expect(app.hasError).toBeTrue();
    expect(app.workspaceName).toBe('File workspace');
  });

  it('starts a new workspace after confirmation and undoes both its graph and identity', () => {
    app.saveAsWorkspace();
    app.confirmSaveAs();
    const id = app.workspaceId;
    (window.confirm as jasmine.Spy).and.returnValue(false);
    app.newWorkspace();
    expect(app.workspaceId).toBe(id);
    (window.confirm as jasmine.Spy).and.returnValue(true);
    app.newWorkspace();
    expect(app.workspaceId).toBeNull();
    expect(app.blockCount).toBe(0);
    app.undo();
    expect(app.workspaceId).toBe(id);
    expect(app.blockCount).toBe(3);
    expect(app.isDirty).toBeFalse();
  });

  it('prevents passive-port dragging but allows output links and non-port body dragging', () => {
    const view = app.paper.requireView<dia.ElementView>(app.graph.getElements()[0]);
    const prevent = spyOn(view, 'preventDefaultInteraction').and.callThrough();
    const input = view.el.querySelector<SVGElement>('[port="in_0"] [joint-selector="hitArea"]')!;
    const output = view.el.querySelector<SVGElement>('[port="out_0"] [joint-selector="hitArea"]')!;
    app.paper.trigger('element:magnet:pointerdown', view, new MouseEvent('mousedown'), input);
    expect(prevent).toHaveBeenCalledTimes(1);
    app.paper.trigger('element:magnet:pointerdown', view, new MouseEvent('mousedown'), output);
    expect(prevent).toHaveBeenCalledTimes(1);
    const event = new MouseEvent('mousedown');
    Object.defineProperty(event, 'target', { value: input });
    app.paper.trigger('element:pointerdown', view, event);
    expect(prevent).toHaveBeenCalledTimes(2);
    const bodyEvent = new MouseEvent('mousedown');
    Object.defineProperty(bodyEvent, 'target', { value: view.el.querySelector('[joint-selector="body"]') });
    app.paper.trigger('element:pointerdown', view, bodyEvent);
    expect(prevent).toHaveBeenCalledTimes(2);
    expect(app.selectedElement).toBe(view.model);
  });

  it('edits inputs, shows computed outputs, and restores values through undo and workspace import', () => {
    const add = app.graph.getElements()[0];
    app.selectElement(add);
    app.updateInputValue('in_0', '2');
    app.updateInputValue('in_1', '3');
    expect(app.selectedEvaluation?.outputs['out_0']).toBe(5);
    app.addInput();
    expect(app.selectedEvaluation?.status).toBe('pending');
    app.updateInputValue('in_2', '4');
    expect(app.selectedEvaluation?.value).toBe(9);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.signal-output').textContent).toContain('9');
    const saved = TestBed.inject(WorkspaceService).exportJson(app.graph.toJSON(), 'Values', null);
    app.updateInputValue('in_2', '10');
    expect(app.selectedEvaluation?.value).toBe(15);
    app.undo();
    app.selectElement(app.graph.getElements()[0]);
    expect(app.selectedEvaluation?.value).toBe(9);
    app.importWorkspaceJson(saved);
    app.selectElement(app.graph.getElements()[0]);
    expect(app.selectedSignalInputs.map(input => input.literal)).toEqual([2, 3, 4]);
    expect(app.selectedEvaluation?.value).toBe(9);
    app.removeInput();
    expect(app.selectedElement!.get('cfc').inputValues).toEqual({ in_0: 2, in_1: 3 });
  });

  it('supports analog source and Boolean input editing and rejects invalid or linked literal changes', () => {
    app.addBlock('AI');
    app.updateSourceValue('12.5');
    expect(app.selectedEvaluation?.value).toBe(12.5);
    app.updateSourceValue('');
    expect(app.selectedEvaluation?.status).toBe('pending');
    app.addBlock('AND');
    app.updateInputValue('in_0', 'true');
    app.updateInputValue('in_1', 'false');
    expect(app.selectedEvaluation?.value).toBeFalse();
    const before = app.graph.toJSON();
    app.updateInputValue('in_1', 'invalid');
    expect(app.hasError).toBeTrue();
    expect(app.graph.toJSON()).toEqual(before);
    app.selectElement(app.graph.getElements()[1]);
    app.updateInputValue('in_0', '5');
    expect(app.statusMessage).toContain('Only unconnected input ports');
    expect(app.graph.toJSON()).toEqual(before);
  });

  it('edits and persists digital sources and renders a truncated, bold control output without saving derived values', async () => {
    app.addBlock('DI');
    const digital = app.selectedElement!;
    expect(app.selectedDataType).toBe('BOOL');
    expect(app.selectedEvaluation?.value).toBeFalse();
    app.updateSourceValue('true');
    expect(app.selectedEvaluation?.value).toBeTrue();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('#digitalValue').value).toBe('true');
    app.addBlock('CO');
    const control = app.selectedElement!;
    const link = new shapes.standard.Link({
      source: { id: digital.id, port: 'out_0' }, target: { id: control.id, port: 'in_0' },
    });
    app.graph.addCell(link);
    const view = app.paper.requireView<dia.ElementView>(control);
    expect(view.findNode('value')!.textContent).toBe('TRUE');
    link.remove();
    app.updateInputValue('in_0', '1234567890123456');
    const full = '1234567890123456';
    expect(view.findNode('value')!.textContent).not.toBe(full);
    expect(view.findNode('value')!.textContent).toContain('123');
    expect(view.findNode('value')!.textContent).toMatch(/\.\.\.|\u2026/);
    expect(view.el.querySelector<SVGTextElement>('[joint-selector="value"]')!.getBBox().width).toBeLessThanOrEqual(control.size().width - 24);
    expect(view.findNode('value')!.getAttribute('font-weight')).toBe('800');
    expect(view.findNode('valueTitle')!.textContent).toBe(full);
    expect(control.attr('value/text')).toBe('Unavailable');
    app.updateSelectedName('Control_Display');
    expect(view.findNode('valueTitle')!.textContent).toBe(full);
    const exported = TestBed.inject(WorkspaceService).exportJson(app.graph.toJSON(), 'Digital controls', null);
    app.importWorkspaceJson(exported);
    expect(app.graph.getCell(digital.id).get('cfc').sourceValue).toBeTrue();
    expect(app.paper.requireView<dia.ElementView>(app.graph.getCell(control.id)).findNode('valueTitle')!.textContent).toBe(full);
  });

  it('formats numeric outputs per block without rounding signals, and persists and undoes the setting', async () => {
    app.addBlock('AI');
    const source = app.selectedElement!;
    app.updateSourceValue('12.34567');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.signal-output').textContent).toContain('12.35');
    app.updateOutputDecimalPlaces(0);
    app.addBlock('CO');
    const output = app.selectedElement!;
    app.updateSelectedSize(240, 100);
    app.graph.addCell(new shapes.standard.Link({
      source: { id: source.id, port: 'out_0' }, target: { id: output.id, port: 'in_0' },
    }));
    app.paper.trigger('link:pointerup');
    const view = app.paper.requireView<dia.ElementView>(output);
    expect(app.selectedEvaluation?.value).toBe(12.34567);
    expect(view.findNode('value')!.textContent).toBe('12.35');
    fixture.detectChanges();
    await fixture.whenStable();
    const select: HTMLSelectElement = fixture.nativeElement.querySelector('#outputDecimalPlaces');
    expect(select.selectedOptions[0].textContent?.trim()).toBe('2');
    select.value = Array.from(select.options).find(option => option.textContent?.trim() === '4')!.value;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(view.findNode('value')!.textContent).toBe('12.3457');
    expect(fixture.nativeElement.querySelector('.signal-output').textContent).toContain('12.3457');
    expect(view.findNode('valueTitle')!.textContent).toBe('12.34567');
    expect(app.selectedEvaluation?.value).toBe(12.34567);
    const exported = TestBed.inject(WorkspaceService).exportJson(app.graph.toJSON(), 'Decimal places', null);
    app.updateOutputDecimalPlaces(0);
    expect(view.findNode('value')!.textContent).toBe('12');
    app.undo();
    app.selectElement(app.graph.getElements().find(element => element.id === output.id)!);
    expect(app.selectedOutputDecimalPlaces).toBe(4);
    app.redo();
    app.selectElement(app.graph.getElements().find(element => element.id === output.id)!);
    expect(app.selectedOutputDecimalPlaces).toBe(0);
    app.importWorkspaceJson(exported);
    app.selectElement(app.graph.getElements().find(element => element.id === output.id)!);
    expect(app.selectedOutputDecimalPlaces).toBe(4);
    expect(app.paper.requireView<dia.ElementView>(app.selectedElement!).findNode('value')!.textContent).toBe('12.3457');
  });

  it('defaults older workspaces to two decimals and rejects invalid precision without changing the graph', () => {
    app.addBlock('CO');
    const output = app.selectedElement!;
    app.updateInputValue('in_0', '-12.346');
    const legacy = app.graph.toJSON();
    for (const cell of legacy.cells) delete cell['cfc']?.outputDecimalPlaces;
    app.importWorkspaceJson(JSON.stringify(legacy));
    app.selectElement(app.graph.getElements().find(element => element.id === output.id)!);
    expect(app.selectedOutputDecimalPlaces).toBe(2);
    expect(app.paper.requireView<dia.ElementView>(app.selectedElement!).findNode('value')!.textContent).toBe('-12.35');
    expect(app.formatOutput(true)).toBe('TRUE');
    expect(app.formatOutput(false)).toBe('FALSE');
    expect(app.formatOutput(undefined)).toBe('Unavailable');
    const before = app.graph.toJSON();
    for (const invalid of [-1, 11, 1.5, NaN]) {
      app.updateOutputDecimalPlaces(invalid);
      expect(app.hasError).toBeTrue();
      expect(app.statusMessage).toContain('whole number from 0 to 10');
      expect(app.graph.toJSON()).toEqual(before);
    }
    app.selectElement(app.graph.getElements().find(element => element.id === output.id)!);
    app.updateInputValue('in_0', '0');
    expect(app.paper.requireView<dia.ElementView>(app.selectedElement!).findNode('value')!.textContent).toBe('0.00');
  });

  it('updates dynamic values once per second without dirtying saved work and stops the timer on destroy', () => {
    fixture.destroy();
    jasmine.clock().install();
    try {
      fixture = TestBed.createComponent(App);
      app = fixture.componentInstance;
      fixture.detectChanges();
      spyOn(Math, 'random').and.returnValue(0.5);
      const advance = spyOn(TestBed.inject(EvaluationService), 'advanceDynamicInputs').and.callThrough();
      app.addBlock('RAMP');
      const source = app.selectedElement!;
      app.addBlock('CO');
      const output = app.selectedElement!;
      app.graph.addCell(new shapes.standard.Link({
        source: { id: source.id, port: 'out_0' }, target: { id: output.id, port: 'in_0' },
      }));
      app.paper.trigger('element:pointerup');
      app.saveAsWorkspace();
      app.workspaceNameDraft = 'Live values';
      app.confirmSaveAs();
      const savedGraph = app.graph.toJSON();
      expect(app.isDirty).toBeFalse();
      jasmine.clock().tick(999);
      expect(app.selectedEvaluation?.value).toBe(0);
      jasmine.clock().tick(1);
      expect(app.selectedEvaluation?.value).toBe(2.5);
      expect(app.paper.requireView<dia.ElementView>(output).findNode('value')!.textContent).toBe('2.50');
      expect(app.paper.requireView<dia.ElementView>(source).findNode('value')!.textContent).toBe('2.50');
      jasmine.clock().tick(1000);
      expect(app.selectedEvaluation?.value).toBe(5);
      expect(advance).toHaveBeenCalledTimes(2);
      expect(app.graph.toJSON()).toEqual(savedGraph);
      expect(app.isDirty).toBeFalse();
      app.undo();
      expect(app.linkCount).toBe(2);
      expect(app.evaluations.get(source.id)!.value).toBe(0);
      fixture.destroy();
      jasmine.clock().tick(2000);
      expect(advance).toHaveBeenCalledTimes(2);
    } finally {
      fixture.destroy();
      jasmine.clock().uninstall();
    }
  });

  it('keeps the selection outline outside visible port circles without changing the graph', () => {
    const element = app.graph.getElements()[0];
    const before = app.graph.toJSON();
    app.selectElement(element);
    const view = app.paper.requireView<dia.ElementView>(element);
    const outline = view.el.querySelector<SVGGraphicsElement>('.joint-highlight-stroke')!;
    const bounds = outline.getBoundingClientRect();
    const port = view.el.querySelector<SVGGraphicsElement>('[port="in_0"] [joint-selector="circle"]')!;
    const circle = port.getBoundingClientRect();
    expect(bounds.left + 2).toBeLessThan(circle.left - 1);
    expect(app.graph.toJSON()).toEqual(before);
  });
});
