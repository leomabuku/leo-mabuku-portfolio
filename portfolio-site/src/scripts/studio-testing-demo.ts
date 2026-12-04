import { renderAnalytics } from './studio-analytics';
export const TESTING_TABS = [
  ['overview','Overview','squares-four'], ['messages','Messages','envelope-simple'], ['projects','Projects','folder-notch'],
  ['assistant','Assistant','sparkle'], ['editor','Site Editor','pencil-simple-line'], ['visitors','Visitors','chart-line-up'],
  ['notes','Notes','article'], ['audit','Audit Log','clock-counter-clockwise'], ['media','Media','images'], ['settings','Settings','gear-six'],
] as const;
export type TestingTab = typeof TESTING_TABS[number][0];
export interface PublicSection { id: string; label: string; content: string }
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const demoNotice = '<p class="studio-alert">Demo workspace · Private-data screens use fictional examples. Leo’s inbox, traffic, account details and private files are never loaded. Changes stay in this tab.</p>';

/** A deny-by-default fixture transport, scoped to this renderer only. Even when
 * the owner is signed in in the same browser it cannot read an owner API. */
export const testingAnalyticsRequest: typeof fetch = async (input, options) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, 'https://tester.invalid');
  const days = [7,30,90,365].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
  let data: unknown;
  if ((options?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase() !== 'GET') return Response.json({ok:false,message:'Demo only. Account connections and server changes are unavailable.'},{status:403});
  switch (url.pathname) {
    case '/api/studio/analytics': data = {ok:true,dbConnected:true,days,totals:{views:126,dailyUniqueVisitors:42,unreadMessages:2},period:{days,current:{from:'2026-11-01',to:'2026-11-07'},previous:{from:'2026-10-25',to:'2026-10-31'}},comparison:{views:{current:126,previous:100,changePercent:26},visitors:{current:42,previous:35,changePercent:20}},events:{project_view:40,article_read:15},trend:[{day:'2026-11-01',views:30,visitors:10},{day:'2026-11-02',views:54,visitors:17},{day:'2026-11-03',views:42,visitors:15}],countries:[{country:'ZM',views:80},{country:'GB',views:46}],cities:[{city:'Demo city',region:null,country:'ZM',views:80}],devices:[{device:'mobile',views:90},{device:'desktop',views:36}],browsers:[{browser:'Chrome',views:126}],pages:[{path:'/',views:80},{path:'/work/',views:46}],acquisition:[{source:'direct',views:80},{source:'search',views:46}],referrers:[{host:'example.com',views:46}],projects:[],articles:[],definitions:{}}; break;
    case '/api/studio/search-console': data={ok:true,connected:true,configured:true,site:'sc-domain:example.com',period:{startDate:'2026-11-01',endDate:'2026-11-07'},totals:{clicks:12,impressions:320,ctr:3.75,position:8},pages:[{key:'https://example.com/',clicks:12,impressions:320,ctr:3.75,position:8}],queries:[{key:'demo portfolio',clicks:12,impressions:320,ctr:3.75,position:8}],devices:[],sitemaps:{note:'Fictional demo data.',items:[]}}; break;
    case '/api/studio/recommendations': data={ok:true,items:[],summary:{}}; break;
    case '/api/studio/health': data={ok:true,measuredAt:'Fictional demo snapshot',origin:'https://example.com',serverTiming:[],latency:{samples:0,daysRecorded:0},vitals:{basis:'unavailable',reason:'Demo only. No real field data was requested.',readings:[]},uptime:{id:'uptime',label:'Demo uptime',value:null,unit:null,basis:'unavailable',source:'No production checks were run.'},sitemap:{basis:'unavailable',reason:'Demo only. No URLs were checked.'}}; break;
    default: return Response.json({ok:false,message:'Unavailable in the demo. No owner endpoint was called.'},{status:403});
  }
  return Response.json(data);
};

export function createTestingDemo(
  host: HTMLElement, sections: () => PublicSection[], navigate: (tab: TestingTab) => void,
  isActive: () => boolean, activity: (action: string, page?: TestingTab) => void,
) {
  let messages = [
    {id:1,name:'Alex Demo',email:'alex@example.com',subject:'A sample project enquiry',body:'I enjoyed exploring this example portfolio. Could we discuss a sample project?',status:'unread'},
    {id:2,name:'Sam Example',email:'sam@example.com',subject:'Demo feedback',body:'This is fictional feedback so you can try the inbox safely.',status:'unread'},
    {id:3,name:'Taylor Demo',email:'taylor@example.com',subject:'A previous example',body:'Try filtering or archiving this sample message.',status:'read'},
  ];
  let filter='all'; let note=''; let savedNote=''; let preference=''; let selectedMedia=false;
  let audit: string[]=[]; let disposed=false;
  const allowed=()=> !disposed && isActive();
  function record(text: string) { audit.unshift(text); audit=audit.slice(0,50); }
  function header(title: string) { host.innerHTML=`<h2>${title}</h2>${demoNotice}`; }
  function messagesView() {
    header('Messages');
    host.insertAdjacentHTML('beforeend',`<div class="studio-testing-actions">${['all','unread','read','archived'].map(f=>`<button type="button" class="studio-btn ${filter===f?'':'secondary'}" data-demo-filter="${f}" aria-pressed="${filter===f}">${f}</button>`).join('')}</div><div class="studio-list">${messages.filter(m=>filter==='all'||m.status===filter).map(m=>`<section class="studio-row"><div class="studio-row-head"><strong>${m.subject}</strong><span class="studio-badge">${m.status}</span></div><p>${m.name} (${m.email})</p><p>${m.body}</p><div class="studio-testing-actions"><button class="studio-btn secondary" data-demo-message="${m.id}" data-operation="read">Mark read</button><button class="studio-btn secondary" data-demo-message="${m.id}" data-operation="archived">Archive</button></div><details><summary>Reply</summary><form data-demo-reply><label>Demo reply<textarea rows="3" required maxlength="3000"></textarea></label><button class="studio-btn" type="submit">Simulate reply</button><p role="status"></p></form></details></section>`).join('')||'<p>No demo messages match this filter.</p>'}</div>`);
    for(const b of host.querySelectorAll<HTMLButtonElement>('[data-demo-filter]')) b.onclick=()=>{if(allowed()){filter=b.dataset.demoFilter!;messagesView();}};
    for(const b of host.querySelectorAll<HTMLButtonElement>('[data-demo-message]')) b.onclick=()=>{if(!allowed())return;const m=messages.find(m=>m.id===Number(b.dataset.demoMessage))!;m.status=b.dataset.operation!;record('Changed a demo message status');activity('demo_interaction','messages');messagesView();};
    for(const form of host.querySelectorAll<HTMLFormElement>('[data-demo-reply]')) form.onsubmit=e=>{e.preventDefault();if(!allowed())return;form.querySelector('[role=status]')!.textContent='Demo reply simulated. No email was sent or saved to Leo’s inbox.';form.querySelector('textarea')!.value='';record('Simulated a demo reply');activity('demo_interaction','messages');};
  }
  async function render(tab: TestingTab) {
    if(!allowed()) return;
    if(tab==='messages') return messagesView();
    if(tab==='visitors') {
      host.innerHTML='<div class="studio-alert">Demo analytics · All figures are fictional. No real traffic or Google data is loaded.</div><div data-demo-analytics></div>';
      await renderAnalytics(host.querySelector('[data-demo-analytics]')!,testingAnalyticsRequest); return;
    }
    if(tab==='overview') {
      header('Overview');
      host.insertAdjacentHTML('beforeend',`<div class="studio-grid"><section class="studio-card"><p>Demo unread messages</p><h3>${messages.filter(m=>m.status==='unread').length}</h3><button class="studio-btn secondary" data-go="messages">Open Messages</button></section><section class="studio-card"><p>Demo page views</p><h3>126</h3><button class="studio-btn secondary" data-go="visitors">View Visitors</button></section><section class="studio-card"><h3>Your testing workspace</h3><p>Try the same navigation and interaction patterns without changing the live portfolio.</p><button class="studio-btn" data-go="assistant">Open Assistant</button></section></div><h3>Try next</h3><div class="studio-testing-actions"><button class="studio-btn secondary" data-go="editor">Preview a site edit</button><button class="studio-btn secondary" data-go="settings">Explore Settings</button></div>`);
    } else if(tab==='projects') {
      header('Projects'); const projects=JSON.parse(sections().find(s=>s.id==='projects')?.content??'[]') as Array<Record<string,unknown>>;
      host.insertAdjacentHTML('beforeend',`<p class="studio-muted">Published public project information, not private repository data. Use Site Editor to try changes.</p><div class="studio-list">${projects.map(p=>`<section class="studio-row"><strong>${escape(p.name??p.title)}</strong><p>${escape(p.description??p.status??'Public portfolio project')}</p><button class="studio-btn secondary" data-go="editor">Preview an edit</button></section>`).join('')}</div>`);
    } else if(tab==='notes') {
      header('Notes'); host.insertAdjacentHTML('beforeend',`<p>Create a local demo note. This does not load Leo’s private draft articles or publish a page.</p><form data-demo-note><label>Demo note<textarea rows="8" maxlength="10000" placeholder="Draft your example note here…">${escape(note)}</textarea></label><button type="submit" class="studio-btn">Preview note</button></form><section class="studio-row" data-demo-note-preview ${savedNote?'':'hidden'}><h3>Unpublished text preview</h3><p></p></section>`);
      host.querySelector('[data-demo-note-preview] p')!.textContent=savedNote;
      const form=host.querySelector<HTMLFormElement>('form')!;form.querySelector('textarea')!.oninput=e=>{if(allowed())note=(e.target as HTMLTextAreaElement).value;};
      form.onsubmit=e=>{e.preventDefault();if(!allowed())return;savedNote=note;const box=host.querySelector<HTMLElement>('[data-demo-note-preview]')!;box.hidden=false;box.querySelector('p')!.textContent=note;record('Previewed a local demo note');activity('demo_interaction','notes');};
    } else if(tab==='media') {
      header('Media');host.insertAdjacentHTML('beforeend',`<p>Explore a sample library item. Uploads and deletion of real files are unavailable in testing.</p><section class="studio-row"><img src="/icons/leo-studio-192.png" width="96" height="96" alt="Public Leo Studio icon" /><p>studio-icon.png · public sample asset</p><button class="studio-btn secondary" data-demo-media>${selectedMedia?'Deselect':'Select'} sample</button><p role="status">${selectedMedia?'Sample selected in this tab only.':''}</p></section><button class="studio-btn secondary" disabled data-testing-unavailable>Upload files — owner only</button>`);host.querySelector<HTMLButtonElement>('[data-demo-media]')!.onclick=()=>{if(allowed()){selectedMedia=!selectedMedia;record('Selected a sample media item');activity('demo_interaction','media');void render('media');}};
    } else if(tab==='audit') {
      header('Audit Log');const list=document.createElement('ol');for(const text of audit){const li=document.createElement('li');li.textContent=text;list.append(li);}host.append(list);if(!audit.length)host.insertAdjacentHTML('beforeend','<p>No local demo actions yet. Leo’s real audit log is never loaded.</p>');
    } else if(tab==='settings') {
      header('Settings');host.insertAdjacentHTML('beforeend',`<details class="studio-settings-group"><summary>Assistant preferences</summary><div class="studio-settings-section"><label>Example response style<select data-demo-preference><option>Balanced</option><option>Concise</option><option>Detailed</option></select></label><p>Local UI preference only. It does not change Leo’s saved memory or provider configuration.</p><p role="status" data-demo-preference-status></p></div></details><details class="studio-settings-group"><summary>Web connections & diagnostics</summary><div class="studio-settings-section"><p>Provider configuration, credentials and account diagnostics are private. The live testing Assistant uses Leo’s approved free Auto chain; web browsing and external account tools are unavailable.</p><button class="studio-btn secondary" disabled data-testing-unavailable>Connect account — owner only</button></div></details><details class="studio-settings-group"><summary>Permissions & publishing</summary><div class="studio-settings-section"><p>Preview-only. No publishing, pull requests, deployments, invitations, email delivery, account changes or access to another tester’s data. Demo controls never call these owner APIs.</p></div></details><details class="studio-settings-group"><summary>Session & privacy</summary><div class="studio-settings-section"><p>Demo state, chats and drafts are kept only in this tab and cleared on reload, expiry, revocation or End session. Leo receives allowlisted activity metadata, not full chats or draft text. Installing or refreshing never extends the 30-minute access limit.</p></div></details>`);
      const select=host.querySelector<HTMLSelectElement>('[data-demo-preference]')!;select.value=preference||'Balanced';select.onchange=()=>{if(allowed()){preference=select.value;host.querySelector('[data-demo-preference-status]')!.textContent='Demo preference selected in this tab only.';activity('demo_interaction','settings');}};
    }
    for(const b of host.querySelectorAll<HTMLButtonElement>('[data-go]'))b.onclick=()=>{if(allowed())navigate(b.dataset.go as TestingTab);};
  }
  return {render,dispose(){disposed=true;messages=[];note='';savedNote='';preference='';audit=[];selectedMedia=false;host.replaceChildren();}};
}
