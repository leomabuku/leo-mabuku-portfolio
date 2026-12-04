import type { StudioEnv } from '../_lib/session';
import { testerKey } from '../_lib/tester';
import { SANDBOX_SECTIONS } from './_sandbox';
export const ACTIVITY_LIMIT = 200;
export const ACTIONS = ['opened_page', 'demo_interaction', 'joined', 'selected_section', 'reset_draft', 'reset_chat', 'opened_assistant', 'opened_editor', 'layout_preview', 'draft_validated', 'draft_rejected', 'assistant_requested', 'assistant_replied', 'assistant_failed', 'ended'] as const;
export type TestingAction = typeof ACTIONS[number];
export interface TestingEvent { at: number; action: TestingAction; page?: string; section?: string; fields?: string[] }
export const ACTION_LABELS: Record<TestingAction, string> = {
  opened_page: 'Opened a testing page', demo_interaction: 'Tried a local demo interaction',
  joined: 'Started a testing session', selected_section: 'Selected a public section', reset_draft: 'Reset a draft to published content', reset_chat: 'Started a new testing conversation', opened_assistant: 'Opened the Assistant', opened_editor: 'Opened the Site Editor', layout_preview: 'Opened the homepage layout preview',
  draft_validated: 'Validated a manual draft', draft_rejected: 'Submitted a draft that did not pass validation', assistant_requested: 'Requested an Assistant response',
  assistant_replied: 'Received an Assistant response', assistant_failed: 'Assistant could not complete the request', ended: 'Ended the testing session',
};
/** Metadata only, atomically capped in the invite record. Never accept prompt,
 * response, draft values, URL, token or arbitrary prose as activity fields. */
export async function recordTestingActivity(env: StudioEnv, id: string, action: TestingAction, section?: unknown, fields?: string[], page?: unknown) {
  const pages: Record<string,string> = {overview:'Overview',messages:'Messages',projects:'Projects',assistant:'Assistant',editor:'Site Editor',visitors:'Visitors',notes:'Notes',audit:'Audit Log',media:'Media',settings:'Settings'};
  const selected = SANDBOX_SECTIONS.find(s => s.id === section);
  const event: TestingEvent = { at: Date.now(), action };
  if (typeof page === 'string' && Object.hasOwn(pages,page)) event.page = pages[page];
  if (selected) {
    event.section = selected.id;
    const record = Array.isArray(selected.data) ? selected.data[0] : selected.data;
    if (fields) event.fields = fields.filter(f => Object.hasOwn(record, f)).slice(0,40);
  }
  if (!env.STUDIO_DB) throw new Error('D1 required for activity recording');
  await env.STUDIO_DB.prepare("UPDATE studio_state SET value = json_set(value, '$.activities', json_insert(COALESCE(json_extract(value, '$.activities'), '[]'), '$[#]', json(?))), updated_at = CURRENT_TIMESTAMP WHERE key = ? AND COALESCE(json_array_length(value, '$.activities'), 0) < ?")
    .bind(JSON.stringify(event), testerKey(id), ACTIVITY_LIMIT).run();
}
export function activitySentence(event: TestingEvent) {
  return `${ACTION_LABELS[event.action] ?? 'Testing action'}${event.page ? ' · ' + event.page : ''}${event.section ? ' · ' + (SANDBOX_SECTIONS.find(s=>s.id===event.section)?.label ?? 'public section') : ''}${event.fields?.length ? ' · fields: ' + event.fields.join(', ') : ''}`;
}
