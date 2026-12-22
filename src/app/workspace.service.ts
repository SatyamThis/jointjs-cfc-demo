import { Injectable } from '@angular/core';
import { anchors, connectionPoints, connectors, dia, layout, routers, shapes } from '@joint/core';
import { BLOCK_KINDS, DATA_TYPES, INPUT_CONFIG, MAX_OUTPUT_DECIMAL_PLACES, isOutputDecimalPlaces, isRecord } from './cfc-model';

export interface WorkspaceRecord {
  version: 1;
  id: string;
  name: string;
  updatedAt: string;
  graph: dia.Graph.JSON;
}

const STORAGE_KEY = 'jointjs-cfc-workspaces';
const SVG_TAGS = new Set(['g', 'rect', 'circle', 'ellipse', 'path', 'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc', 'defs', 'marker', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask']);

@Injectable({ providedIn: 'root' })
export class WorkspaceService {
  list(): WorkspaceRecord[] {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === null) {
      const legacy = localStorage.getItem('jointjs-cfc-studio');
      if (legacy === null) return [];
      const graph: unknown = JSON.parse(legacy);
      this.validateGraph(graph);
      return [{ version: 1, id: 'legacy-cfc-workspace', name: 'Recovered workspace', updatedAt: new Date(0).toISOString(), graph }];
    }
    const value: unknown = JSON.parse(saved);
    if (!Array.isArray(value)) throw new Error('Workspace storage is invalid. Import a JSON backup to recover.');
    const records = value.map(item => this.readRecord(item));
    if (new Set(records.map(record => record.id)).size !== records.length) {
      throw new Error('Workspace storage contains duplicate IDs.');
    }
    return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  save(graph: dia.Graph.JSON, name: string, id: string | null): WorkspaceRecord {
    const workspaceName = name.trim();
    if (!workspaceName) throw new Error('Enter a workspace name.');
    this.validateGraph(graph);
    const records = this.list();
    const record: WorkspaceRecord = {
      version: 1,
      id: id ?? crypto.randomUUID(),
      name: workspaceName,
      updatedAt: new Date().toISOString(),
      graph: structuredClone(graph),
    };
    const index = records.findIndex(item => item.id === record.id);
    if (index < 0) records.push(record); else records[index] = record;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    return record;
  }

  get(id: string): WorkspaceRecord {
    const record = this.list().find(item => item.id === id);
    if (!record) throw new Error('The selected workspace no longer exists.');
    return record;
  }

  importJson(serialized: string, fallbackName = 'Imported workspace'): WorkspaceRecord {
    const value: unknown = JSON.parse(serialized);
    if (isRecord(value) && 'graph' in value) return this.readRecord(value);
    this.validateGraph(value);
    return { version: 1, id: crypto.randomUUID(), name: fallbackName, updatedAt: new Date().toISOString(), graph: value };
  }

  exportJson(graph: dia.Graph.JSON, name: string, id: string | null): string {
    this.validateGraph(graph);
    const record: WorkspaceRecord = {
      version: 1, id: id ?? crypto.randomUUID(), name,
      updatedAt: new Date().toISOString(), graph,
    };
    return JSON.stringify(record, null, 2);
  }

  private readRecord(value: unknown): WorkspaceRecord {
    if (!isRecord(value) || value['version'] !== 1
      || typeof value['id'] !== 'string' || !value['id']
      || typeof value['name'] !== 'string' || !value['name'].trim()
      || typeof value['updatedAt'] !== 'string' || !Number.isFinite(Date.parse(value['updatedAt']))) {
      throw new Error('Invalid workspace record or unsupported workspace version.');
    }
    this.validateGraph(value['graph']);
    return { version: 1, id: value['id'], name: value['name'], updatedAt: value['updatedAt'], graph: value['graph'] };
  }

  validateGraph(value: unknown): asserts value is dia.Graph.JSON {
    if (!isRecord(value) || !Array.isArray(value['cells'])) throw new Error('Expected JointJS graph JSON with a cells array.');
    this.validateJson(value);
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const cell of value['cells']) {
      if (!isRecord(cell) || typeof cell['id'] !== 'string' || !cell['id'] || ids.has(cell['id'])) {
        throw new Error('Diagram contains invalid or duplicate cell IDs.');
      }
      ids.add(cell['id']);
      if (cell['type'] === 'standard.Link') {
        this.validateNamedOption(cell['router'], routers, 'router');
        this.validateNamedOption(cell['connector'], connectors, 'connector');
        if (cell['labels'] !== undefined && !Array.isArray(cell['labels'])) throw new Error('Invalid link labels.');
        if (cell['vertices'] !== undefined) {
          if (!Array.isArray(cell['vertices']) || !cell['vertices'].every(point => this.isPoint(point))) {
            throw new Error('Invalid link vertices.');
          }
        }
        continue;
      }
      if (cell['type'] !== 'standard.Rectangle') throw new Error('Unsupported diagram element.');
      const meta = cell['cfc'];
      const size = cell['size'];
      const ports = cell['ports'];
      if (!isRecord(meta) || !BLOCK_KINDS.some(type => type === meta['type'])
        || !DATA_TYPES.some(type => type === meta['dataType'])
        || typeof meta['name'] !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(meta['name'])
        || names.has(meta['name']) || !this.isPoint(cell['position'])
        || !isRecord(size) || !this.positiveNumber(size['width']) || !this.positiveNumber(size['height'])
        || !isRecord(ports) || !isRecord(ports['groups']) || !Array.isArray(ports['items'])) {
        throw new Error('Diagram contains invalid block properties, dimensions or ports.');
      }
      names.add(meta['name']);
      if (meta['outputDecimalPlaces'] !== undefined && !isOutputDecimalPlaces(meta['outputDecimalPlaces'])) {
        throw new Error(`Output decimal places must be a whole number from 0 to ${MAX_OUTPUT_DECIMAL_PLACES}.`);
      }
      const portIds = new Set<string>();
      for (const port of ports['items']) {
        if (!isRecord(port) || typeof port['id'] !== 'string' || !port['id'] || portIds.has(port['id'])
          || (port['group'] !== 'in' && port['group'] !== 'out')
          || !isRecord(ports['groups'][port['group']])) throw new Error('Invalid or unsupported block port.');
        portIds.add(port['id']);
      }
      if (meta['sourceValue'] !== undefined) {
        const valid = meta['type'] === 'DI' ? typeof meta['sourceValue'] === 'boolean'
          : meta['type'] === 'AI' && typeof meta['sourceValue'] === 'number' && Number.isFinite(meta['sourceValue']);
        if (!valid) throw new Error(meta['type'] === 'DI' ? 'Invalid digital input value.' : 'Invalid analog input value.');
      }
      if (meta['inputValues'] !== undefined) {
        if (!isRecord(meta['inputValues'])) throw new Error('Invalid input values.');
        for (const [id, input] of Object.entries(meta['inputValues'])) {
          if (!ports['items'].some(port => isRecord(port) && port['id'] === id && port['group'] === 'in')
            || (typeof input !== 'boolean' && (typeof input !== 'number' || !Number.isFinite(input)))) {
            throw new Error('Input values must reference an existing input port and contain a finite number or Boolean.');
          }
        }
      }
      for (const group of Object.values(ports['groups'])) {
        if (!isRecord(group)) throw new Error('Invalid port group.');
        this.validateNamedOption(group['position'], layout.Port, 'port layout');
        if (group['label'] !== undefined) {
          if (!isRecord(group['label'])) throw new Error('Invalid port label.');
          this.validateNamedOption(group['label']['position'], layout.PortLabel, 'port label layout');
        }
      }
      const kind = BLOCK_KINDS.find(type => type === meta['type'])!;
      const config = INPUT_CONFIG[kind];
      if (config) {
        const count = ports['items'].filter(port => isRecord(port) && port['group'] === 'in').length;
        if (count < config.minInputs || (config.maxInputs !== null && count > config.maxInputs)
          || (meta['currentInputCount'] !== undefined && meta['currentInputCount'] !== count)
          || (meta['minInputs'] !== undefined && meta['minInputs'] !== config.minInputs)
          || (meta['maxInputs'] !== undefined && meta['maxInputs'] !== config.maxInputs)) {
          throw new Error('Invalid dynamic input configuration.');
        }
      }
    }
    // Stage deserialization before touching the live graph; never rebuild or discard saved attributes.
    const candidate = new dia.Graph({}, { cellNamespace: shapes });
    candidate.fromJSON({ ...value, cells: value['cells'] });
    const targets = new Set<string>();
    for (const link of candidate.getLinks()) {
      const source = link.source();
      const target = link.target();
      this.validateNamedOption(source.anchor, anchors, 'source anchor');
      this.validateNamedOption(target.anchor, anchors, 'target anchor');
      this.validateNamedOption(source.connectionPoint, connectionPoints, 'source connection point');
      this.validateNamedOption(target.connectionPoint, connectionPoints, 'target connection point');
      const from = source.id !== undefined ? candidate.getCell(source.id) : undefined;
      const to = target.id !== undefined ? candidate.getCell(target.id) : undefined;
      const targetKey = JSON.stringify([target.id, target.port]);
      if (!from?.isElement() || !to?.isElement() || from === to
        || typeof source.port !== 'string' || typeof target.port !== 'string'
        || from.getPort(source.port)?.group !== 'out'
        || to.getPort(target.port)?.group !== 'in' || targets.has(targetKey)) {
        throw new Error('Connections must join a supported output to a free input on another block.');
      }
      targets.add(targetKey);
    }
  }

  private validateNamedOption(value: unknown, namespace: object, description: string): void {
    if (value === undefined) return;
    const name = typeof value === 'string' ? value : isRecord(value) ? value['name'] : undefined;
    if (typeof name !== 'string' || !Object.hasOwn(namespace, name)) throw new Error(`Unsupported ${description}.`);
  }

  private isPoint(value: unknown): boolean {
    return isRecord(value) && typeof value['x'] === 'number' && Number.isFinite(value['x'])
      && typeof value['y'] === 'number' && Number.isFinite(value['y']);
  }

  private positiveNumber(value: unknown): boolean {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
  }

  private validateJson(value: unknown, depth = 0, svgAttributes = false): void {
    if (depth > 60) throw new Error('Workspace JSON is too deeply nested.');
    if (Array.isArray(value)) {
      value.forEach(item => this.validateJson(item, depth + 1, svgAttributes));
    } else if (isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        // Imported SVG must remain inert; supported JSON markup and all safe metadata are preserved.
        if (['__proto__', 'prototype', 'constructor'].includes(key)
          || (svgAttributes && (['html', 'href', 'xlink:href'].includes(key) || /^on[a-z]+$/i.test(key)))
          || (key === 'tagName' && (typeof item !== 'string' || !SVG_TAGS.has(item)))
          || (key === 'markup' && !Array.isArray(item))) throw new Error('Unsupported active content or SVG markup in workspace.');
        this.validateJson(item, depth + 1, svgAttributes || key === 'attrs' || key === 'attributes');
      }
    } else if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Workspace contains a non-finite number.');
    } else if (svgAttributes && typeof value === 'string') {
      const externalUrl = [...value.matchAll(/url\(([^)]*)\)/gi)]
        .some(match => !match[1].trim().replace(/^["']|["']$/g, '').startsWith('#'));
      if (/javascript\s*:|data\s*:/i.test(value) || externalUrl) {
        throw new Error('Unsupported external or active content in workspace.');
      }
    }
  }
}
