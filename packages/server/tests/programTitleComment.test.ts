import { describe, expect, it } from 'vitest';
import { readProgramTitleComment } from '../src/lib/programTitleComment';

describe('program title comment', () => {
  it.each([
    ['%\r\nO0457 (SHAFT A)\r\n(OTHER)', 'SHAFT A'],
    ['%\r\nO0457\r\n(SHAFT A)\r\nG00', 'SHAFT A'],
    ['O0457 ( )\n(SHAFT A)', 'SHAFT A'],
    ['O0457\n\n(SHAFT A)', ''],
    ['O0457\nG00 (SETUP)\n(SHAFT A)', ''],
    ['O0457\r(ITEM)', 'ITEM'],
    ['O0457\n(ITEM) G00', ''],
    ['O0457\nG00\nO0458 (OTHER)', ''],
  ])('uses only the title and adjacent comment in %j', (program, expected) => {
    expect(readProgramTitleComment(program)).toBe(expected);
  });
});
