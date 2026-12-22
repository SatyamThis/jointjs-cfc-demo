import { dia, shapes } from '@joint/core';
import { WorkspaceService } from './workspace.service';

describe('WorkspaceService', () => {
  let service: WorkspaceService;
  let storage: Map<string, string>;
  let graph: dia.Graph;

  beforeEach(() => {
    service = new WorkspaceService();
    storage = new Map();
    spyOn(Storage.prototype, 'getItem').and.callFake(key => storage.get(key) ?? null);
    spyOn(Storage.prototype, 'setItem').and.callFake((key, value) => { storage.set(key, value); });
    graph = new dia.Graph({}, { cellNamespace: shapes });
    const element = new shapes.standard.Rectangle({
      id: 'add_1', position: { x: 50, y: 90 }, size: { width: 160, height: 140 },
      ports: { groups: { in: { position: 'left' }, out: { position: 'right' } }, items: [
        { id: 'in_0', group: 'in' }, { id: 'in_1', group: 'in' }, { id: 'out_0', group: 'out' },
      ] },
      cfc: { name: 'ADD_001', type: 'ADD', dataType: 'REAL', minInputs: 2, maxInputs: null, currentInputCount: 2 },
      customProperties: { units: 'bar', online: true },
    });
    graph.addCell(element);
  });

  it('preserves the complete graph and metadata across storage and export/import', () => {
    graph.set('engineering', { version: 7 });
    const element = graph.getElements()[0];
    element.set('cfc', { ...element.get('cfc'), inputValues: { in_0: 0, in_1: 5.25 }, outputDecimalPlaces: 4 });
    const first = service.save(graph.toJSON(), 'Plant', null);
    graph.getElements()[0].position(150, 190);
    const updated = service.save(graph.toJSON(), 'Plant', first.id);
    expect(updated.id).toBe(first.id);
    expect(service.list().length).toBe(1);
    expect(service.get(first.id).graph).toEqual(graph.toJSON());
    const exported = service.exportJson(updated.graph, updated.name, updated.id);
    expect(service.importJson(exported).graph).toEqual(updated.graph);
    expect(service.importJson(JSON.stringify(updated.graph), 'Raw backup').name).toBe('Raw backup');
    const restored = new dia.Graph({}, { cellNamespace: shapes }).fromJSON(service.importJson(exported).graph);
    expect(restored.toJSON()).toEqual(graph.toJSON());
  });

  it('recovers the previous MVP storage record without discarding its original ports', () => {
    const before = graph.toJSON();
    storage.set('jointjs-cfc-studio', JSON.stringify(before));
    const legacy = service.list()[0];
    expect(legacy.id).toBe('legacy-cfc-workspace');
    expect(legacy.graph).toEqual(before);
    service.save(legacy.graph, 'Recovered project', legacy.id);
    expect(service.list()[0].name).toBe('Recovered project');
    expect(storage.get('jointjs-cfc-studio')).toBe(JSON.stringify(before));
  });

  it('rejects unsupported versions, malformed ports and invalid dynamic input metadata', () => {
    const serialized = JSON.parse(service.exportJson(graph.toJSON(), 'Plant', null));
    serialized.version = 2;
    expect(() => service.importJson(JSON.stringify(serialized))).toThrowError(/version/);
    const invalid = graph.toJSON();
    invalid.cells[0]['ports'].items[0].group = 'unsupported';
    expect(() => service.validateGraph(invalid)).toThrowError(/port/);
    const invalidCount = graph.toJSON();
    invalidCount.cells[0]['cfc'].currentInputCount = 3;
    expect(() => service.validateGraph(invalidCount)).toThrowError(/dynamic input/);
    expect(() => service.importJson('{"cells": [null]}')).toThrowError(/cell IDs/);
  });

  it('rejects active SVG but preserves safe JSON markup and internal paint references', () => {
    const element = graph.getElements()[0];
    element.set('markup', [{ tagName: 'rect', selector: 'body' }, { tagName: 'text', selector: 'label' }]);
    element.attr('body/fill', 'url("#local-gradient")');
    expect(() => service.validateGraph(graph.toJSON())).not.toThrow();
    element.set('markup', [{ tagName: 'script' }]);
    expect(() => service.validateGraph(graph.toJSON())).toThrowError(/active content/);
  });

  it('rejects invalid stored signal values and accepts finite numbers and Booleans', () => {
    const element = graph.getElements()[0];
    const meta = element.get('cfc');
    element.set('cfc', { ...meta, inputValues: { in_0: 0, in_1: false } });
    expect(() => service.validateGraph(graph.toJSON())).not.toThrow();
    for (const inputValues of [{ out_0: 1 }, { unknown: 2 }, { in_0: '3' }, { in_0: null }, { in_0: Infinity }, []]) {
      element.set('cfc', { ...meta, inputValues });
      expect(() => service.validateGraph(graph.toJSON())).toThrowError(/Input values|input values|non-finite/);
    }
    element.set('cfc', { ...meta, sourceValue: 1 });
    expect(() => service.validateGraph(graph.toJSON())).toThrowError(/analog input value/);
    element.set('cfc', { ...meta, type: 'AI', sourceValue: 0 });
    expect(() => service.validateGraph(graph.toJSON())).not.toThrow();
    for (const sourceValue of ['2', false, Infinity]) {
      element.set('cfc', { ...meta, type: 'AI', sourceValue });
      expect(() => service.validateGraph(graph.toJSON())).toThrowError(/analog input value|non-finite/);
    }
    element.set('cfc', { ...meta, type: 'DI', sourceValue: false });
    const digital = service.save(graph.toJSON(), 'Digital', null);
    expect(service.get(digital.id).graph).toEqual(graph.toJSON());
    for (const sourceValue of [0, 'true']) {
      element.set('cfc', { ...meta, type: 'DI', sourceValue });
      expect(() => service.validateGraph(graph.toJSON())).toThrowError(/digital input value/);
    }
  });

  it('accepts optional output precision and rejects unsupported decimal-place settings', () => {
    const element = graph.getElements()[0];
    const meta = element.get('cfc');
    expect(() => service.validateGraph(graph.toJSON())).not.toThrow();
    for (const outputDecimalPlaces of [0, 2, 10]) {
      element.set('cfc', { ...meta, outputDecimalPlaces });
      expect(() => service.validateGraph(graph.toJSON())).not.toThrow();
    }
    for (const outputDecimalPlaces of [-1, 11, 2.5, '2', null]) {
      element.set('cfc', { ...meta, outputDecimalPlaces });
      expect(() => service.validateGraph(graph.toJSON())).toThrowError(/Output decimal places.*0 to 10/);
    }
  });

  it('surfaces corrupt storage and quota failures without overwriting stored work', () => {
    storage.set('jointjs-cfc-workspaces', '{broken');
    expect(() => service.save(graph.toJSON(), 'Plant', null)).toThrow();
    expect(storage.get('jointjs-cfc-workspaces')).toBe('{broken');
    storage.clear();
    (Storage.prototype.setItem as jasmine.Spy).and.throwError('Quota exceeded');
    expect(() => service.save(graph.toJSON(), 'Plant', null)).toThrowError('Quota exceeded');
    expect(storage.size).toBe(0);
  });
});
