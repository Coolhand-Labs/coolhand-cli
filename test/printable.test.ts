import { printable, prose } from '../src/printable.js';

describe('printable', () => {
  test.each(['plain text', '', 'with spaces and — unicode', 'quotes "stay" as they are'])('leaves %j unchanged', (text) => {
    expect(printable(text)).toBe(text);
  });

  test.each([
    ['x\rVerdict: fake', '"x\\rVerdict: fake"'],
    ['x\nfake line', '"x\\nfake line"'],
    ['a\tb', '"a\\tb"'],
    ['a\r\nb', '"a\\r\\nb"'],
  ])('quotes %j', (text, expected) => {
    expect(printable(text)).toBe(expected);
  });
});

describe('prose', () => {
  test('keeps line breaks and tabs readable', () => {
    expect(prose('one\ntwo\n\tthree')).toBe('one\ntwo\n\tthree');
  });

  test('reads \\r\\n as \\n', () => {
    expect(prose('one\r\ntwo\r\n')).toBe('one\ntwo\n');
  });

  test('quotes the whole text when a lone \\r remains', () => {
    expect(prose('one\rVerdict: fake')).toBe('"one\\rVerdict: fake"');
    expect(prose('one\r\ntwo\rthree')).toBe('"one\\ntwo\\rthree"');
  });

  test('accepts a number', () => {
    expect(prose(42)).toBe('42');
  });
});
