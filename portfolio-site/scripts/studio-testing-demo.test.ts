// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import hero from '../src/data/hero.json';
import { renderTestingStudio } from '../src/scripts/studio-testing';
import { TESTING_TABS, testingAnalyticsRequest } from '../src/scripts/studio-testing-demo';
vi.mock('../src/scripts/studio-proposal-preview', () => ({ openProposalPreview: vi.fn() }));
const cleanups: Array<()=>void> = [];
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
function setup() {
  const fetch=vi.fn(async (url: RequestInfo|URL, options?:RequestInit)=>{
    const path=String(url);
    if(!path.startsWith('/api/studio/testing/')) throw new Error('Owner API requested: '+path);
    if(path.endsWith('/sandbox'))return Response.json({ok:true,sections:[{id:'hero',label:'Homepage hero',content:JSON.stringify(hero)}]});
    if(path.endsWith('/session'))return Response.json({ok:true,requests:1});
    if(path.endsWith('/chat'))return Response.json({ok:true,reply:'A testing-only reply.',answeredBy:'Mock free model'});
    return Response.json({ok:true});
  });vi.stubGlobal('fetch',fetch);return fetch;
}
async function workspace() {const node=document.createElement('div');document.body.append(node);cleanups.push(await renderTestingStudio(node,{id:'tester',label:'<img src=x onerror=alert(1)>',requests:0,expiresAt:Date.now()+1800000}));return node;}
function click(node:HTMLElement, selector:string) {node.querySelector<HTMLButtonElement>(selector)!.click();}
beforeEach(()=>{
  HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  HTMLDialogElement.prototype.close=function(){this.open=false;};
});
afterEach(()=>{for(const stop of cleanups.splice(0))stop();document.body.replaceChildren();vi.unstubAllGlobals();vi.useRealTimers();});
describe('full tester experience with isolated data',()=>{
  it('offers every Studio navigation section, starting on Overview, without requesting owner APIs',async()=>{
    const fetch=setup();const node=await workspace();
    expect(node.querySelector('[data-testing-title]')?.textContent).toBe('Overview');
    for(const [tab,title] of TESTING_TABS){click(node,`[data-testing-tab="${tab}"]`);await flush();expect(node.querySelector('[data-testing-title]')?.textContent).toBe(title);}
    expect(fetch.mock.calls.every(([url])=>String(url).startsWith('/api/studio/testing/'))).toBe(true);
    expect(node.querySelector('[data-testing-label] img')).toBeNull();
    expect(localStorage.length+sessionStorage.length).toBe(0);
  });
  it('allows filtering, archiving and a simulated reply without email/network mutations',async()=>{
    const fetch=setup();const node=await workspace();click(node,'[data-testing-tab="messages"]');await flush();
    click(node,'[data-demo-message="1"][data-operation="archived"]');click(node,'[data-demo-filter="archived"]');
    expect(node.querySelector('[data-testing-demo]')?.textContent).toContain('sample project enquiry');
    const form=node.querySelector<HTMLFormElement>('[data-demo-reply]')!;form.querySelector('textarea')!.value='DO NOT SEND';form.dispatchEvent(new Event('submit',{cancelable:true}));
    expect(form.textContent).toContain('No email was sent');
    expect(fetch.mock.calls.some(([url])=>String(url).includes('/reply'))).toBe(false);
    const second=await workspace();click(second,'[data-testing-tab="messages"]');
    expect(second.querySelector('[data-demo-message="1"]')?.closest('.studio-row')?.textContent).toContain('unread');
  });
  it('uses the real analytics renderer but only the fixture transport, including recommendations and Search Console',async()=>{
    const fetch=setup();const node=await workspace();click(node,'[data-testing-tab="visitors"]');await flush();
    expect(node.querySelector('[data-testing-demo]')?.textContent).toContain('126');
    for(const button of node.querySelectorAll<HTMLButtonElement>('[data-analytics-tab]')){button.click();await flush();}
    expect(fetch.mock.calls.every(([url])=>String(url).startsWith('/api/studio/testing/'))).toBe(true);
    expect((await testingAnalyticsRequest('/api/studio/google/connect',{method:'POST'})).status).toBe(403);
    expect((await testingAnalyticsRequest('/api/studio/messages')).status).toBe(403);
  });
  it('keeps only the tester’s own bounded chat history, never fetches Leo’s history, and clears it on expiry',async()=>{
    vi.useFakeTimers();const fetch=setup();const node=await workspace();click(node,'[data-testing-tab="assistant"]');click(node,'[data-testing-history]');
    expect(node.querySelector('[data-testing-history-list]')?.textContent).toContain('No earlier testing conversations');
    click(node,'[data-testing-history-dialog] [data-testing-dialog-close]');
    node.querySelector<HTMLTextAreaElement>('[data-testing-chat-form] textarea')!.value='My isolated test chat';
    node.querySelector('form[data-testing-chat-form]')!.dispatchEvent(new Event('submit',{cancelable:true}));await flush();
    click(node,'[data-testing-reset-chat]');click(node,'[data-testing-history]');
    expect(node.querySelector('[data-testing-history-list]')?.textContent).toContain('My isolated test chat');
    click(node,'[data-testing-history-list] button');expect(node.querySelector('[data-testing-transcript]')?.textContent).toContain('My isolated test chat');
    expect(fetch.mock.calls.some(([url])=>String(url).includes('/sessions'))).toBe(false);
    await vi.advanceTimersByTimeAsync(1800000);
    expect(node.textContent).not.toContain('My isolated test chat');expect(node.querySelector('textarea')).toBeNull();
    expect(node.querySelector('[data-testing-countdown]')?.textContent).toBe('Session ended');
  });
  it('clears local demo drafts/replies on expiry, and a fresh workspace starts clean',async()=>{
    vi.useFakeTimers();setup();const node=await workspace();click(node,'[data-testing-tab="notes"]');
    const area=node.querySelector<HTMLTextAreaElement>('[data-demo-note] textarea')!;area.value='<img src=x> private-looking demo sentinel';area.dispatchEvent(new Event('input'));
    node.querySelector('form[data-demo-note]')!.dispatchEvent(new Event('submit',{cancelable:true}));
    expect(node.querySelector('[data-demo-note-preview] img')).toBeNull();
    click(node,'[data-testing-tab="settings"]');click(node,'[data-testing-tab="notes"]');expect(node.querySelector<HTMLTextAreaElement>('[data-demo-note] textarea')?.value).toContain('sentinel');
    await vi.advanceTimersByTimeAsync(1800000);expect(node.textContent).not.toContain('sentinel');
    const next=await workspace();click(next,'[data-testing-tab="notes"]');expect(next.querySelector<HTMLTextAreaElement>('[data-demo-note] textarea')?.value).toBe('');
  });
});
