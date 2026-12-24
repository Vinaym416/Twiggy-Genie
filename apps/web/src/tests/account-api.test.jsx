import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { createAccountApi, ENDPOINTS, ApiError } from '../lib/api';
import { useAccountApi } from '../hooks/use-account-api';

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers:{'Content-Type':'application/json'}});
afterEach(cleanup);
describe('centralized external account API', () => {
  it('makes no account request before API_URL is configured', async () => {
    const fetcher = vi.fn(); const api = createAccountApi('', ENDPOINTS, fetcher);
    await expect(api.login({email:'test@example.com',password:'test-only'})).rejects.toThrow('Account service is not connected');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('uses configured paths and verifies a cookie session after login', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ok:true})).mockResolvedValueOnce(json({user:{id:'test-user'}}));
    const api = createAccountApi('https://account.example/api/', {...ENDPOINTS,login:'/auth/login'}, fetcher);
    await expect(api.login({email:'test@example.com',password:'test-only'})).resolves.toMatchObject({user:{id:'test-user'}});
    expect(fetcher.mock.calls[0]).toEqual(['https://account.example/api/auth/login',expect.objectContaining({method:'POST',credentials:'include',body:JSON.stringify({email:'test@example.com',password:'test-only'})})]);
    expect(fetcher.mock.calls[1]).toEqual(['https://account.example/api/session',expect.objectContaining({method:'GET',credentials:'include',cache:'no-store'})]);
  });
  it('does not treat a successful registration or an invalid user as proof of sign-in', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({user:{id:'unverified'}})).mockResolvedValueOnce(json({user:{email:'test@example.com'}}));
    const result = await createAccountApi('/api',ENDPOINTS,fetcher).register({email:'test@example.com',password:'test-only'});
    expect(result.user).toBeNull(); expect(fetcher.mock.calls[0][0]).toBe('/api/register');
  });
  it('maps expired sessions to anonymous without inventing an account', async () => {
    const api = createAccountApi('/api',ENDPOINTS,vi.fn().mockResolvedValue(json({},401)));
    await expect(api.session()).resolves.toEqual({user:null,profile:null,needsProfile:false});
  });
  it('does not echo private server errors or submitted passwords', async () => {
    const api = createAccountApi('/api',ENDPOINTS,vi.fn().mockResolvedValue(json({message:'test-only-password internal stack'},500)));
    await expect(api.login({password:'test-only-password'})).rejects.toThrow('Your account service could not complete this request');
  });
  it('supports no-content logout and profile updates with server readback', async () => {
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(null,{status:204})).mockResolvedValueOnce(json({ok:true})).mockResolvedValueOnce(json({user:{id:'test-user'},profile:{city:'Pune'}}));
    const api=createAccountApi('/api',ENDPOINTS,fetcher);
    await api.logout(); const result=await api.saveProfile({city:'Pune'});
    expect(fetcher.mock.calls[0][0]).toBe('/api/logout');
    expect(fetcher.mock.calls[1][1].method).toBe('PATCH');expect(result.profile.city).toBe('Pune');
  });
});

function Probe({api,onSessionChange}) {
  const model=useAccountApi({api,onSessionChange});
  return <><p role="status">{model.auth.status}</p><p>{model.profile?.city}</p><p role="alert">{model.error}</p><button onClick={()=>model.actions.login({email:'test@example.com',password:'test-only'})}>Login</button><button onClick={model.actions.logout}>Logout</button></>;
}
const session={user:{id:'test-user'},profile:{city:'Pune'},needsProfile:false};
describe('account controller uses only server-confirmed sessions', () => {
  it('restores the service-confirmed session on mount', async () => {
    render(<Probe api={{configured:true,session:vi.fn().mockResolvedValue(session)}}/>);
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('authenticated'));
    expect(screen.getByText('Pune')).toBeVisible();
  });
  it('refuses dashboard access when login does not confirm a session', async () => {
    render(<Probe api={{configured:false,login:vi.fn().mockResolvedValue({user:null})}}/>);
    fireEvent.click(screen.getByText('Login'));
    await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('No active session was confirmed'));
    expect(screen.getByRole('status')).toHaveTextContent('anonymous');
  });
  it('keeps the user signed in if logout fails', async () => {
    render(<Probe api={{configured:true,session:vi.fn().mockResolvedValue(session),logout:vi.fn().mockRejectedValue(new ApiError('Could not sign out'))}}/>);
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('authenticated'));
    fireEvent.click(screen.getByText('Logout'));
    await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('Could not sign out'));
    expect(screen.getByRole('status')).toHaveTextContent('authenticated');
  });
  it('clears account-owned preferences and chat on confirmed logout', async () => {
    const onChange=vi.fn();
    render(<Probe onSessionChange={onChange} api={{configured:true,session:vi.fn().mockResolvedValue(session),logout:vi.fn().mockResolvedValue(null)}}/>);
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('authenticated'));
    fireEvent.click(screen.getByText('Logout'));
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('anonymous'));
    expect(screen.queryByText('Pune')).toBeNull();expect(onChange).toHaveBeenCalledOnce();
  });
});