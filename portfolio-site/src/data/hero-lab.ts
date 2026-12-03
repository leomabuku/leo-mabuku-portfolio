/**
 * The program the hero lab displays and executes — one source of truth for the
 * rendered code, the word-to-line map and the strings sent to the worker.
 */
export const heroProgramLines = [
  'mulimo matalikilo() {',
  '    zina a = 12',
  '    zina b = 8',
  '    amba(a + b)',
  '    amba(a * b)',
  '}',
] as const;

export const heroProgram = heroProgramLines.join('\n');

export const heroWords = [
  {
    word: 'mulimo',
    gloss: 'function',
    lines: [0],
    note: 'mulimo matalikilo() opens the main function the interpreter runs first.',
  },
  {
    word: 'zina',
    gloss: 'declare a variable',
    lines: [1, 2],
    note: 'zina gives a name to a value. Here it holds two numbers, twelve and eight.',
  },
  {
    word: 'amba()',
    gloss: 'print a value',
    lines: [3, 4],
    note: 'amba() writes to the program output: the sum, then the product.',
  },
] as const;

/** Every option below is displayed verbatim and sent to the same real worker. */
export const heroPrograms = [
  { id: 'arithmetic', name: 'Variables & arithmetic', lines: [...heroProgramLines], words: [...heroWords], diagnostic: false },
  { id: 'loop', name: 'A counting loop', lines: ['mulimo matalikilo() {', '    induluka i kuzwa 1 kusika 5 {', '        amba(i)', '    }', '}'], words: [
    { word: 'mulimo', gloss: 'function', lines: [0], note: 'mulimo matalikilo() opens the main function.' },
    { word: 'induluka', gloss: 'repeat', lines: [1, 2, 3], note: 'induluka repeats the block for each value from one to five.' },
    { word: 'amba()', gloss: 'print a value', lines: [2], note: 'amba(i) prints the current number on each pass.' },
  ], diagnostic: false },
  { id: 'diagnostic', name: 'Try a syntax error', lines: ['mulimo matalikilo() {', '    amba(12 + )', '}'], words: [
    { word: 'mulimo', gloss: 'function', lines: [0], note: 'The main function is valid; the expression below is deliberately incomplete.' },
    { word: 'amba()', gloss: 'incomplete expression', lines: [1], note: 'There is no value after +. Run this example to see the actual parser diagnostic.' },
  ], diagnostic: true },
];
