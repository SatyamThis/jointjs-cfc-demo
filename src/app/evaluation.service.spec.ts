import { dia, shapes } from '@joint/core';
import { BlockKind, SignalValue } from './cfc-model';
import { EvaluationService } from './evaluation.service';

describe('Demo evaluation', () => {
  let graph: dia.Graph;
  let evaluator: EvaluationService;

  beforeEach(() => {
    graph = new dia.Graph({}, { cellNamespace: shapes });
    evaluator = new EvaluationService();
  });

  function block(type: BlockKind, values: SignalValue[]): dia.Element {
    const id = `${type}_${graph.getElements().length}`;
    const element = new shapes.standard.Rectangle({
      id, ports: { items: [
        ...values.map((_value, index) => ({ id: `in_${index}`, group: 'in' })),
        { id: 'out_0', group: 'out' },
      ] },
      cfc: { name: id, type, dataType: type === 'AND' || type === 'OR' || type === 'NOT' ? 'BOOL' : 'REAL',
        inputValues: Object.fromEntries(values.map((value, index) => [`in_${index}`, value])) },
    });
    graph.addCell(element);
    return element;
  }

  it('calculates arithmetic and multi-input operations without modifying graph JSON', () => {
    const cases: [BlockKind, number[], number][] = [
      ['ADD', [2, 3, 4], 9], ['SUB', [9, 4], 5], ['MUL', [2, 3, 4], 24],
      ['DIV', [9, 4], 2.25], ['MIN', [2, -3, 4], -3], ['MAX', [2, -3, 4], 4],
    ];
    for (const [kind, values, expected] of cases) {
      const element = block(kind, values);
      const before = graph.toJSON();
      const result = evaluator.evaluate(graph).get(element.id)!;
      expect(result.status).toBe('ready');
      expect(result.outputs['out_0']).toBe(expected);
      expect(graph.toJSON()).toEqual(before);
    }
  });

  it('calculates Boolean operations and preserves FALSE instead of treating it as missing', () => {
    const and = block('AND', [true, true, false]);
    const or = block('OR', [false, false, true]);
    const not = block('NOT', [false]);
    const results = evaluator.evaluate(graph);
    expect(results.get(and.id)!.value).toBeFalse();
    expect(results.get(or.id)!.value).toBeTrue();
    expect(results.get(not.id)!.value).toBeTrue();
  });

  it('propagates AI through ADD to AO, overriding a connected literal and recalculating on disconnection', () => {
    const source = block('AI', []);
    source.set('cfc', { ...source.get('cfc'), sourceValue: 10 });
    const add = block('ADD', [100, 3]);
    const output = block('AO', [0]);
    output.removePort('out_0');
    const link = new shapes.standard.Link({ source: { id: source.id, port: 'out_0' }, target: { id: add.id, port: 'in_0' } });
    graph.addCells([link, new shapes.standard.Link({ source: { id: add.id, port: 'out_0' }, target: { id: output.id, port: 'in_0' } })]);
    expect(evaluator.evaluate(graph).get(output.id)!.value).toBe(13);
    source.set('cfc', { ...source.get('cfc'), sourceValue: 0 });
    expect(evaluator.evaluate(graph).get(output.id)!.value).toBe(3);
    link.remove();
    expect(evaluator.evaluate(graph).get(output.id)!.value).toBe(103);
  });

  it('reports missing values, division by zero, mismatches and non-finite results without stale outputs', () => {
    const missing = block('ADD', [1, 2]);
    missing.set('cfc', { ...missing.get('cfc'), inputValues: { in_1: 2 } });
    const divide = block('DIV', [1, 0]);
    const mismatch = block('AND', [true, 1]);
    const overflow = block('MUL', [Number.MAX_VALUE, 2]);
    const results = evaluator.evaluate(graph);
    expect(results.get(missing.id)!.status).toBe('pending');
    expect(results.get(divide.id)!.message).toBe('Division by zero.');
    expect(results.get(mismatch.id)!.message).toContain('Boolean');
    expect(results.get(overflow.id)!.message).toContain('not a finite number');
    for (const result of results.values()) expect(result.outputs).toEqual({});
    divide.set('cfc', { ...divide.get('cfc'), inputValues: { in_0: 1, in_1: 2 } });
    expect(evaluator.evaluate(graph).get(divide.id)!.value).toBe(0.5);
  });

  it('reports PID and feedback cycles explicitly, while independent blocks still evaluate', () => {
    const first = block('ADD', [1, 2]);
    const second = block('MUL', [3, 4]);
    const independent = block('SUB', [5, 1]);
    const pid = block('PID', [1, 2, 3]);
    graph.addCells([
      new shapes.standard.Link({ source: { id: first.id, port: 'out_0' }, target: { id: second.id, port: 'in_0' } }),
      new shapes.standard.Link({ source: { id: second.id, port: 'out_0' }, target: { id: first.id, port: 'in_0' } }),
    ]);
    const results = evaluator.evaluate(graph);
    expect(results.get(first.id)!.message).toContain('Feedback cycles');
    expect(results.get(second.id)!.status).toBe('error');
    expect(results.get(pid.id)!.message).toContain('time-based runtime');
    expect(results.get(independent.id)!.value).toBe(4);
  });

  it('still exposes later linked input values when another input is missing', () => {
    const add = block('ADD', [1, 2]);
    add.set('cfc', { ...add.get('cfc'), inputValues: {} });
    const source = block('AI', []);
    source.set('cfc', { ...source.get('cfc'), sourceValue: 7 });
    graph.addCell(new shapes.standard.Link({
      source: { id: source.id, port: 'out_0' }, target: { id: add.id, port: 'in_1' },
    }));
    const result = evaluator.evaluate(graph).get(add.id)!;
    expect(result.status).toBe('pending');
    expect(result.inputs['in_1']).toBe(7);
    expect(result.outputs).toEqual({});
  });

  it('supplies digital values to logic and control outputs, including FALSE', () => {
    const source = block('DI', []);
    source.set('cfc', { ...source.get('cfc'), sourceValue: false });
    const not = block('NOT', [false]);
    const output = block('CO', [0]);
    output.removePort('out_0');
    graph.addCells([
      new shapes.standard.Link({ source: { id: source.id, port: 'out_0' }, target: { id: not.id, port: 'in_0' } }),
      new shapes.standard.Link({ source: { id: not.id, port: 'out_0' }, target: { id: output.id, port: 'in_0' } }),
    ]);
    expect(evaluator.evaluate(graph).get(output.id)!.value).toBeTrue();
    source.set('cfc', { ...source.get('cfc'), sourceValue: true });
    expect(evaluator.evaluate(graph).get(output.id)!.value).toBeFalse();
    source.set('cfc', { ...source.get('cfc'), sourceValue: 1 });
    expect(evaluator.evaluate(graph).get(output.id)!.message).toContain('Boolean');
  });

  it('increments dynamic inputs by floats from 0 to 5 and wraps exact and overflowing totals at 100', () => {
    const source = block('RAMP', []);
    const random = spyOn(Math, 'random').and.returnValue(0.9);
    expect(evaluator.evaluate(graph).get(source.id)!.value).toBe(0);
    for (let tick = 0; tick < 22; tick++) evaluator.advanceDynamicInputs(graph);
    expect(evaluator.evaluate(graph).get(source.id)!.value).toBe(99);
    random.and.returnValue(0.6);
    evaluator.advanceDynamicInputs(graph);
    expect(evaluator.evaluate(graph).get(source.id)!.value).toBe(2);
    evaluator.resetDynamicInputs();
    random.and.returnValue(1);
    for (let tick = 0; tick < 20; tick++) evaluator.advanceDynamicInputs(graph);
    expect(evaluator.evaluate(graph).get(source.id)!.value).toBe(0);
    random.and.returnValue(0);
    evaluator.advanceDynamicInputs(graph);
    expect(evaluator.evaluate(graph).get(source.id)!.value).toBe(0);
    source.remove();
    evaluator.evaluate(graph);
    graph.addCell(source);
    expect(evaluator.evaluate(graph).get(source.id)!.value).toBe(0);
  });
});
