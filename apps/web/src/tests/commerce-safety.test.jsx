import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { afterEach } from 'vitest';
import { CheckoutPreview, TrackingTimeline, LiveCart } from '../components/genie/commerce';
import { ConversationFeed, AccountMenu, WorkspaceShell } from '../components/genie/workspace';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { serverSlug, shellQuote } from '../components/genie/connect';
afterEach(cleanup);
const base = { approvalId: 'server-approved-snapshot', stage: 'PREVIEW', total: 2200, items: [], address: 'Supplied address', eta: '30 min', expiresAt: '2099-01-01T00:00:00Z' };
describe('server-owned checkout', () => {
 it('binds first explicit approval to displayed ID, not placement', () => { const fn = vi.fn(); render(<CheckoutPreview preview={base} onApprove={fn} now={0}/>); fireEvent.click(screen.getByRole('button', {name:'Approve order', exact:true})); expect(fn).toHaveBeenCalledWith({approvalId:base.approvalId,text:'Approve order',stage:'PREVIEW'}); expect(screen.queryByRole('button',{name:'Confirm again',exact:true})).toBeNull(); });
 it('requires a separate server stage for second approval above 2000', () => { const fn = vi.fn(); render(<CheckoutPreview preview={{...base, stage:'RECONFIRM_REQUIRED'}} onApprove={fn} now={0}/>); expect(fn).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button',{name:'Confirm again',exact:true})); expect(fn).toHaveBeenCalledWith({approvalId:base.approvalId,text:'Confirm again',stage:'RECONFIRM_REQUIRED'}); });
 it('expired snapshot cannot approve', () => { render(<CheckoutPreview preview={{...base,expiresAt:'2020-01-01T00:00:00Z'}} now={Date.parse('2026-01-01')}/>); expect(screen.queryByRole('button',{name:'Approve order',exact:true})).toBeNull(); expect(screen.getByRole('alert')).toHaveTextContent('no longer current'); });
 it('stale snapshot cannot approve', () => { render(<CheckoutPreview preview={{...base,stale:true}} now={0}/>); expect(screen.queryByRole('button',{name:'Approve order',exact:true})).toBeNull(); });
 it('tracking does not fabricate placement from reconfirmation', () => { const {container} = render(<TrackingTimeline order={{status:'RECONFIRM_REQUIRED'}}/>); expect(container).toBeEmptyDOMElement(); });
 it('uses passed cart total rather than client calculation', () => { render(<LiveCart cart={{items:[{id:'item',name:'Supplied dish',restaurant:'Supplied restaurant',quantity:2,lineTotal:100}], total:147,eta:'20 min'}}/>); expect(screen.getByText('₹147.00')).toBeVisible(); expect(document.querySelector('.count')).toHaveTextContent('2'); });
});
describe('safe connection command', () => {
 it('escapes embedded quotes', () => { expect(shellQuote("https://example.com/'bad")).toBe("'https://example.com/'\\''bad'"); });
 it('avoids reserved server names', () => { expect(serverSlug('Workspace')).toBe('workspace-app'); expect(serverSlug('Tŵiggy Génie')).toBe('twiggy-genie'); });
});

describe('customer conversation rendering', () => {
 it('renders a safe Markdown table and limits initial cards to five', () => {
  const dishes=Array.from({length:8}, (_,i)=>({id:'dish'+i,name:'Food '+i,price:100,eta:'20 min',rating:4,spice_level:2}));
  const {container}=render(<ConversationFeed messages={[
    {id:'blank',role:'assistant',text:' '},
    {id:'reply',role:'assistant',text:'**Options**\n| Dish | Price |\n| --- | --- |\n| Dosa | 100 |',dishes},
  ]}/>);
  expect(container.querySelectorAll('.assistant-message')).toHaveLength(1);
  expect(screen.getByRole('table')).toBeVisible();
  expect(screen.getByText('Options').tagName).toBe('STRONG');
  expect(screen.getAllByRole('article')).toHaveLength(5);
  fireEvent.click(screen.getByRole('button',{name:'Show more dishes'}));
  expect(screen.getAllByRole('article')).toHaveLength(8);
 });
});

describe('account dropdown', () => {
 it('opens the account menu and invokes the real logout callback only on Sign out', async () => {
  const logout = vi.fn();
  const route = createRootRoute({component: () => <AccountMenu auth={{status:'authenticated',user:{email:'customer@example.test'}}} onLogout={logout}/>});
  const router = createRouter({ routeTree: route, history: createMemoryHistory({initialEntries:['/']}) });
  render(<RouterProvider router={router}/>);
  const trigger = await screen.findByRole('button',{name:'Account menu'});
  expect(screen.queryByRole('menuitem',{name:'Sign out'})).toBeNull();
  fireEvent.keyDown(trigger,{key:'Enter'});
  const item = await screen.findByRole('menuitem',{name:'Sign out'});
  expect(screen.queryByRole('menuitem',{name:'Manage your account'})).toBeNull();
  expect(logout).not.toHaveBeenCalled();
  fireEvent.click(item);
  expect(logout).toHaveBeenCalledTimes(1);
 });
});


it('shows upcoming delivery stages without claiming they are completed', () => {
  render(<TrackingTimeline order={{id:'test-order',placedAt:'2026-12-25T01:00:00Z',status:'ACCEPTED',timeline:[
    {status:'PLACED',completed:true,at:'2026-12-25T01:00:00Z'},
    {status:'ACCEPTED',completed:true,at:'2026-12-25T01:01:00Z'},
    {status:'PREPARING',completed:false},
    {status:'OUT_FOR_DELIVERY',completed:false},
    {status:'DELIVERED',completed:false}
  ]}}/>);
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2');
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax','5');
  expect(screen.getAllByText('Upcoming')).toHaveLength(3);
  expect(screen.getByText('On the way')).toBeVisible();
});


it('clears the composer immediately, blocks duplicate sends and restores failed text', async () => {
  let resolve;
  const sendMessage=vi.fn(()=>new Promise(done=>{resolve=done;}));
  const route=createRootRoute({component:()=> <WorkspaceShell data={{connected:true,actions:{sendMessage},messages:[],conversations:[],cart:{items:[]},status:'ready'}}/>});
  const router=createRouter({routeTree:route,history:createMemoryHistory({initialEntries:['/']})});
  render(<RouterProvider router={router}/>);
  const input=await screen.findByRole('textbox',{name:'Message Genie'});
  fireEvent.change(input,{target:{value:'Hello'}});
  fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  expect(input).toHaveValue('');
  expect(sendMessage).toHaveBeenCalledTimes(1);
  fireEvent.change(input,{target:{value:'another message'}});
  fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  expect(sendMessage).toHaveBeenCalledTimes(1);
  await act(async()=>resolve(true));
  expect(input).toHaveValue('another message');
  fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  expect(input).toHaveValue('');
  await act(async()=>resolve(false));
  await waitFor(()=>expect(input).toHaveValue('another message'));
});
