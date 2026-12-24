import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
const call = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-start', () => ({useServerFn: () => call}));
vi.mock('../lib/recommendations.functions', () => ({getFoodRecommendation: vi.fn()}));
import { GenieProvider, useGenie } from '../hooks/use-genie';
import { accountApi } from '../lib/api';
afterEach(() => {cleanup();call.mockReset();vi.restoreAllMocks();});
function Probe() { const model=useGenie();return <><button onClick={() => model.actions.sendMessage('Dinner')}>Ask</button><span role="status">{model.busy?'busy':'ready'}</span><span>{model.recommendationError}</span>{model.messages.map(m => <p key={m.id}>{m.text}</p>)}</>; }
const profile={city:'Pune',diet:'veg',allergens:['peanut'],budget:400,address:'Private address',email:'private@example.com'};
function AccountProbe() { const model=useGenie(); return <><button onClick={()=>model.actions.login({email:'test@example.com',password:'test-only'})}>Login</button><button onClick={()=>model.actions.sendMessage('Dinner')}>Ask</button><button onClick={model.actions.logout}>Logout</button><p role="status">{model.auth.status}</p>{model.messages.map(m=><p key={m.id}>{m.text}</p>)}</>; }
describe('recommendation chat', () => {
 it('requires explicitly provided city and diet', async () => {render(<GenieProvider><Probe/></GenieProvider>);fireEvent.click(screen.getByText('Ask'));expect(call).not.toHaveBeenCalled();expect(screen.getByText(/Set your city/)).toBeVisible();});
 it('sends minimal user profile and renders real returned text', async () => {call.mockResolvedValue({ok:true,text:'A returned meal idea'});render(<GenieProvider value={{profile}}><Probe/></GenieProvider>);fireEvent.click(screen.getByText('Ask'));await waitFor(() => expect(screen.getByText('A returned meal idea')).toBeVisible());expect(call.mock.calls[0][0].data.profile).toEqual({city:'Pune',diet:'veg',allergens:['peanut'],budget:400});});
 it('clears loading on failure without a fake response', async () => {call.mockResolvedValue({ok:false,error:'Gateway unavailable'});render(<GenieProvider value={{profile}}><Probe/></GenieProvider>);fireEvent.click(screen.getByText('Ask'));await waitFor(() => expect(screen.getByText('Gateway unavailable')).toBeVisible());expect(screen.getByRole('status')).toHaveTextContent('ready');expect(call).toHaveBeenCalledTimes(1);});
 it('does not restore a previous account conversation when an AI answer arrives after logout', async () => {
  vi.spyOn(accountApi,'session').mockResolvedValue({user:null,profile:null,needsProfile:false});
  vi.spyOn(accountApi,'login').mockResolvedValue({user:{id:'test-user'},profile,needsProfile:false});
  vi.spyOn(accountApi,'logout').mockResolvedValue(null);
  let resolve; call.mockImplementation(()=>new Promise(done=>{resolve=done;}));
  render(<GenieProvider><AccountProbe/></GenieProvider>);
  fireEvent.click(screen.getByText('Login'));await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('authenticated'));
  fireEvent.click(screen.getByText('Ask'));await waitFor(()=>expect(screen.getByText('Dinner')).toBeVisible());
  fireEvent.click(screen.getByText('Logout'));await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('anonymous'));
  await act(async()=>resolve({ok:true,text:'Previous account answer'}));
  expect(screen.queryByText('Dinner')).toBeNull();expect(screen.queryByText('Previous account answer')).toBeNull();
 });
});
