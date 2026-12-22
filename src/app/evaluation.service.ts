import { Injectable } from '@angular/core';
import { dia } from '@joint/core';
import { BlockMetadata, SignalValue, isLogicBlock } from './cfc-model';

export interface BlockEvaluation {
  status: 'ready' | 'pending' | 'error';
  message: string;
  inputs: Record<string, SignalValue>;
  outputs: Record<string, SignalValue>;
  value?: SignalValue;
}

@Injectable({ providedIn: 'root' })
export class EvaluationService {
  private readonly dynamicValues = new Map<dia.Cell.ID, number>();

  resetDynamicInputs(): void {
    this.dynamicValues.clear();
  }

  advanceDynamicInputs(graph: dia.Graph): boolean {
    const sources = graph.getElements().filter(element => element.get('cfc').type === 'RAMP');
    for (const source of sources) {
      const current = this.dynamicValues.get(source.id) ?? 0;
      this.dynamicValues.set(source.id, (current + Math.random() * 5) % 100);
    }
    return sources.length > 0;
  }

  evaluate(graph: dia.Graph): Map<dia.Cell.ID, BlockEvaluation> {
    for (const id of this.dynamicValues.keys()) {
      const element = graph.getCell(id);
      if (!element?.isElement() || element.get('cfc').type !== 'RAMP') this.dynamicValues.delete(id);
    }
    const results = new Map<dia.Cell.ID, BlockEvaluation>();
    const visiting = new Set<dia.Cell.ID>();
    const incoming = new Map<dia.Cell.ID, Map<string, dia.Link>>();
    for (const link of graph.getLinks()) {
      const target = link.target();
      if (target.id === undefined || !target.port) continue;
      let ports = incoming.get(target.id);
      if (!ports) incoming.set(target.id, ports = new Map());
      ports.set(target.port, link);
    }
    const unavailable = (status: 'pending' | 'error', message: string, inputs: Record<string, SignalValue> = {}): BlockEvaluation =>
      ({ status, message, inputs, outputs: {} });

    const visit = (element: dia.Element): BlockEvaluation => {
      const cached = results.get(element.id);
      if (cached) return cached;
      if (visiting.has(element.id)) return unavailable('error', 'Feedback cycles are not supported by demo evaluation.');
      visiting.add(element.id);
      const meta: BlockMetadata = element.get('cfc');
      const inputs: Record<string, SignalValue> = {};
      let result: BlockEvaluation;
      if (meta.type === 'PID') {
        result = unavailable('error', 'PID requires a time-based runtime and is not supported by demo evaluation.');
      } else {
        let blocked: BlockEvaluation | undefined;
        for (const port of element.getPorts().filter(item => item.group === 'in')) {
          const id = String(port.id);
          const link = incoming.get(element.id)?.get(id);
          let value: SignalValue | undefined;
          if (link) {
            const source = link.source();
            const from = source.id !== undefined ? graph.getCell(source.id) : undefined;
            if (!from?.isElement() || !source.port || from.getPort(source.port)?.group !== 'out') {
              blocked = unavailable('error', 'An input has an invalid source connection.', inputs);
              continue;
            }
            const upstream = visit(from);
            if (upstream.status !== 'ready') {
              const sourceMeta: BlockMetadata = from.get('cfc');
              if (!blocked || upstream.status === 'error') {
                blocked = unavailable(upstream.status, `${sourceMeta.name}: ${upstream.message}`, inputs);
              }
              continue;
            }
            value = upstream.outputs[source.port];
          } else {
            value = meta.inputValues?.[id];
          }
          if (value === undefined) {
            const name = port.attrs?.['text']?.['text'] ?? id;
            blocked ??= unavailable('pending', `Enter a value or connect input ${name}.`, inputs);
            continue;
          }
          inputs[id] = value;
        }
        result = blocked ?? this.compute(meta, element, inputs);
      }
      visiting.delete(element.id);
      results.set(element.id, result);
      return result;
    };

    for (const element of graph.getElements()) visit(element);
    return results;
  }

  private compute(meta: BlockMetadata, element: dia.Element, inputs: Record<string, SignalValue>): BlockEvaluation {
    const unavailable = (status: 'pending' | 'error', message: string): BlockEvaluation =>
      ({ status, message, inputs, outputs: {} });
    const values = Object.values(inputs);
    let value: SignalValue;
    if (meta.type === 'AI') {
      if (meta.sourceValue === undefined) return unavailable('pending', 'Enter an analog input value.');
      if (typeof meta.sourceValue !== 'number' || !Number.isFinite(meta.sourceValue)) return unavailable('error', 'Analog input must be a finite number.');
      value = meta.sourceValue;
    } else if (meta.type === 'DI') {
      if (meta.sourceValue === undefined) return unavailable('pending', 'Choose a digital input value.');
      if (typeof meta.sourceValue !== 'boolean') return unavailable('error', 'Digital input must be a Boolean value.');
      value = meta.sourceValue;
    } else if (meta.type === 'RAMP') {
      value = this.dynamicValues.get(element.id) ?? 0;
    } else if (meta.type === 'CO') {
      if (values.length !== 1) return unavailable('error', 'Control output requires one input.');
      value = values[0];
      if (typeof value !== 'boolean' && (typeof value !== 'number' || !Number.isFinite(value))) {
        return unavailable('error', 'Control output requires a finite number or Boolean.');
      }
    } else if (isLogicBlock(meta.type)) {
      if (!values.every((item): item is boolean => typeof item === 'boolean')) {
        return unavailable('error', 'Logic inputs must be Boolean values.');
      }
      if ((meta.type === 'NOT' && values.length !== 1) || (meta.type !== 'NOT' && values.length < 2)) {
        return unavailable('error', 'Invalid number of logic inputs.');
      }
      value = meta.type === 'NOT' ? !values[0] : meta.type === 'AND' ? values.every(Boolean) : values.some(Boolean);
    } else {
      if (!values.every((item): item is number => typeof item === 'number' && Number.isFinite(item))) {
        return unavailable('error', 'Arithmetic and analog inputs must be finite numbers.');
      }
      if ((meta.type === 'AO' && values.length !== 1)
        || ((meta.type === 'SUB' || meta.type === 'DIV') && values.length !== 2)
        || (meta.type !== 'AO' && meta.type !== 'SUB' && meta.type !== 'DIV' && values.length < 2)) {
        return unavailable('error', 'Invalid number of numeric inputs.');
      }
      switch (meta.type) {
        case 'ADD': value = values.reduce((sum, item) => sum + item, 0); break;
        case 'SUB': value = values[0] - values[1]; break;
        case 'MUL': value = values.reduce((product, item) => product * item, 1); break;
        case 'DIV':
          if (values[1] === 0) return unavailable('error', 'Division by zero.');
          value = values[0] / values[1];
          break;
        case 'MIN': value = values.reduce((minimum, item) => Math.min(minimum, item)); break;
        case 'MAX': value = values.reduce((maximum, item) => Math.max(maximum, item)); break;
        case 'AO': value = values[0]; break;
        default: return unavailable('error', 'This block is not supported by demo evaluation.');
      }
      if (!Number.isFinite(value)) return unavailable('error', 'The calculated result is not a finite number.');
    }
    const outputs: Record<string, SignalValue> = {};
    for (const port of element.getPorts().filter(item => item.group === 'out')) outputs[String(port.id)] = value;
    return { status: 'ready', message: 'Calculated demo value', inputs, outputs, value };
  }
}
