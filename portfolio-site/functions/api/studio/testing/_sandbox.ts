import hero from '../../../../src/data/hero.json';
import profile from '../../../../src/data/profile.json';
import projects from '../../../../src/data/projects.json';
import experience from '../../../../src/data/experience.json';
import education from '../../../../src/data/education.json';
import certifications from '../../../../src/data/certifications.json';
import skills from '../../../../src/data/skillGroups.json';
import hackathons from '../../../../src/data/hackathons.json';
import { validateProposal, type ProposedChange } from '../ai/_lib';

// Only data already rendered on public portfolio pages. No draft articles,
// repo reads, owner history/memory, bindings, analytics or inbox queries.
export const SANDBOX_SECTIONS = [
  { id: 'hero', label: 'Homepage hero', file: 'hero.json', data: hero },
  { id: 'profile', label: 'Profile & contact', file: 'profile.json', data: profile },
  { id: 'projects', label: 'Projects', file: 'projects.json', data: projects },
  { id: 'experience', label: 'Experience', file: 'experience.json', data: experience },
  { id: 'education', label: 'Education', file: 'education.json', data: education },
  { id: 'certifications', label: 'Certifications', file: 'certifications.json', data: certifications },
  { id: 'skills', label: 'Skills', file: 'skillGroups.json', data: skills },
  { id: 'hackathons', label: 'Hackathons', file: 'hackathons.json', data: hackathons },
];
export function sandboxSection(id: unknown) { return SANDBOX_SECTIONS.find(s => s.id === id); }
export function sandboxChange(sectionId: unknown, content: unknown): { change: ProposedChange | null; issue: string | null } {
  const section = sandboxSection(sectionId);
  if (!section || typeof content !== 'string' || content.length > 120000) return { change: null, issue: 'Choose a supported public section and supply a bounded JSON draft.' };
  const checked = validateProposal({ title: 'Tester sandbox preview', changes: [{ path: 'portfolio-site/src/data/' + section.file, content }] });
  return { change: checked.proposal?.changes[0] ?? null, issue: checked.issue };
}
