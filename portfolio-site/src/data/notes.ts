export interface NoteItem {
  title: string;
  href: string;
  date: string;
  readingTime: string;
  dek: string;
  topic: string;
  tags: string[];
}

export const notes: NoteItem[] = [
  {
    title: 'From an Idea to TongaLang: My Journey Building a Programming Language in Zambia',
    href: '/notes/from-an-idea-to-tongalang/',
    date: '12 November 2026',
    readingTime: '12 min read',
    dek: 'The story behind the project: a question in January, a nervous proposal defence in February, a working interpreter by April, and an A grade at the final defence.',
    topic: 'TongaLang',
    tags: ['tongalang', 'python', 'programming', 'zambia'],
  },
  {
    title: 'TongaLang: Building a Programming Language with Tonga-Derived Syntax',
    href: '/notes/tongalang-language-design/',
    date: '11 November 2026',
    readingTime: '8 min read',
    dek: 'How I built an interpreted educational language with Tonga-derived keywords, a Python runtime and a guided desktop IDE.',
    topic: 'Programming Languages',
    tags: ['tongalang', 'python', 'compilers', 'education'],
  },
  {
    title: 'Inside TongaLang: How I Built an Interpreter in Python',
    href: '/notes/tongalang-interpreter-internals/',
    date: '11 November 2026',
    readingTime: '9 min read',
    dek: 'A technical walkthrough of the lexer, parser, abstract syntax tree, runtime environment and interpreter architecture.',
    topic: 'Programming Languages',
    tags: ['python', 'compilers', 'ast', 'tongalang'],
  },
  {
    title: 'Designing a Beginner-Friendly Programming IDE for TongaLang',
    href: '/notes/tongalang-beginner-ide/',
    date: '11 November 2026',
    readingTime: '8 min read',
    dek: 'How diagnostics, safe fixes, AST exploration and responsive input shape the learning experience.',
    topic: 'Developer Tools',
    tags: ['devtools', 'ux', 'python', 'tongalang'],
  },
  {
    title: 'Building Smart Water Zambia: Connecting IoT, Mobile and Web Applications',
    href: '/notes/smart-water-zambia-architecture/',
    date: '11 November 2026',
    readingTime: '9 min read',
    dek: 'An engineering walkthrough of ESP32 telemetry, the shared API, operator dashboard and Android client.',
    topic: 'IoT & Systems',
    tags: ['iot', 'esp32', 'nodejs', 'architecture'],
  },
  {
    title: 'Mapping Water Infrastructure and Community Reports in Smart Water Zambia',
    href: '/notes/smart-water-geographic-insights/',
    date: '11 November 2026',
    readingTime: '8 min read',
    dek: 'What the current Leaflet map does, how geographic data is validated, and what a deeper GIS workflow requires.',
    topic: 'GIS & Civic Technology',
    tags: ['gis', 'leaflet', 'civictech', 'iot'],
  },
  {
    title: 'What 48 hours at GreenCode actually taught me about shipping',
    href: '/notes/greencode-48-hours/',
    date: '2 November 2026',
    readingTime: '7 min read',
    dek: 'Two days, a water problem and no working prototype. What survived contact with the clock, and what I’d do differently.',
    topic: 'Building',
    tags: ['hackathon', 'shipping', 'watertech', 'lessons'],
  },
  {
    title: 'Leo Studio: Capabilities Overview',
    href: '/notes/leo-studio-capabilities/',
    date: '2 December 2026',
    readingTime: '5 min read',
    dek: 'What Leo Studio can edit, generate and manage on this portfolio, and the rules it follows before anything is published.',
    topic: 'Building',
    tags: ['studio', 'capabilities', 'portfolio'],
  },
];
