export interface ServiceEvidenceLink {
  label: string;
  href: string;
}

export interface ServiceItem {
  id: string;
  title: string;
  tier: 'primary' | 'additional';
  summary: string;
  deliverables: string[];
  stack?: string[];
  evidence: ServiceEvidenceLink[];
}

export const servicesCopy = {
  eyebrow: '03 / What I can build',
  headingLine1: 'What I can help',
  headingLine2: 'you build.',
  intro:
    'I am a Computer Science graduate and independent developer who builds practical digital products, business tools and connected systems — from the interface to the underlying logic.',
  ctaLabel: 'Discuss a project',
  ctaHref: '/contact/?subject=Project%20enquiry',
  ctaNote:
    'Tell me what you are trying to solve. We can work out the right approach and scope together.',
  secondaryLabel: 'Explore all case studies',
  secondaryHref: '/work/',
};

export const services: ServiceItem[] = [
  {
    id: 'websites-web-apps',
    title: 'Websites and web applications',
    tier: 'primary',
    summary:
      'Responsive websites, customer-facing portals, admin panels and database-backed web applications built to be clear, fast and maintainable.',
    deliverables: [
      'Business and organisation websites',
      'Web applications, portals and admin dashboards',
      'Backend APIs, databases and interface improvements',
    ],
    stack: ['React', 'Astro', 'TypeScript', 'Node.js', 'FastAPI', 'PostgreSQL', 'Supabase', 'Firebase'],
    evidence: [
      { label: 'This portfolio', href: '/work/portfolio-website/' },
      { label: 'Smart Water Zambia', href: '/work/smartwater-zambia/' },
    ],
  },
  {
    id: 'custom-business-systems',
    title: 'Custom business systems',
    tier: 'primary',
    summary:
      'Operational tools that replace repetitive spreadsheets and keep customer, subscriber, payment-record and access workflows in one place.',
    deliverables: [
      'Customer, member or subscriber management tools',
      'Subscription and payment-record workflows',
      'Digital record keeping and role-based admin views',
    ],
    evidence: [
      { label: 'SubTrack BH', href: '/work/subtrack-bh/' },
      { label: 'Leo M. Suppliers', href: '/experience/leo-m-suppliers/' },
    ],
  },
  {
    id: 'android-development',
    title: 'Android application development',
    tier: 'primary',
    summary:
      'Custom Android apps and business utilities connected to APIs, authentication and databases, as well as debugging and improvements to existing apps.',
    deliverables: [
      'Custom Android utilities and productivity apps',
      'Mobile interfaces connected to cloud backends',
      'Feature additions, debugging and UI polish',
    ],
    stack: ['Kotlin', 'Jetpack Compose', 'Firebase', 'SQL'],
    evidence: [
      { label: 'SubTrack BH', href: '/work/subtrack-bh/' },
      { label: 'CBU-FIND', href: '/work/cbu-find/' },
    ],
  },
  {
    id: 'ai-integrations',
    title: 'AI integrations and automation',
    tier: 'primary',
    summary:
      'Practical AI features wired into real applications — from website chatbots and assisted search to automating repetitive information-processing tasks.',
    deliverables: [
      'AI chatbots for websites or defined workflows',
      'AI-assisted search, information and support tools',
      'Model API integrations for existing applications',
    ],
    evidence: [{ label: 'Portfolio & Leo Studio AI', href: '/work/portfolio-website/' }],
  },
  {
    id: 'data-dashboards',
    title: 'Data dashboards and reporting',
    tier: 'additional',
    summary:
      'Clear reporting interfaces and monitoring dashboards built around existing operational data.',
    deliverables: [
      'SQL-backed operational reporting interfaces',
      'Charting, map views and monitoring dashboards',
      'Power BI reports where data and scope fit',
    ],
    stack: ['Chart.js', 'Leaflet', 'SQL', 'Power BI'],
    evidence: [{ label: 'Smart Water Zambia', href: '/work/smartwater-zambia/' }],
  },
  {
    id: 'connected-systems',
    title: 'Connected systems and network solutions',
    tier: 'additional',
    summary:
      'Scoped IoT prototypes, sensor-to-dashboard pipelines and practical small-network setup and troubleshooting.',
    deliverables: [
      'ESP32 proof-of-concept and sensor monitoring prototypes',
      'Basic LAN planning and Wi-Fi coverage advice',
      'Basic MikroTik RouterOS setup and troubleshooting',
    ],
    stack: ['ESP32', 'MikroTik RouterOS', 'LAN'],
    evidence: [
      { label: 'Smart Water Zambia', href: '/work/smartwater-zambia/' },
      { label: 'SubTrack BH', href: '/work/subtrack-bh/' },
    ],
  },
];
