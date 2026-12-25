import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const model = vi.hoisted(() => ({auth:null}));
vi.mock('../hooks/genie-context', () => ({useGenie: () => model}));
vi.mock('@tanstack/react-router', () => ({Navigate: ({to}) => <p>Redirect to {to}</p>}));
import { SessionBoundary } from '../components/genie/session-boundary';
afterEach(cleanup);
describe('service-owned session navigation', () => {
 it('hides the dashboard before login', () => {model.auth={status:'anonymous',user:null};render(<SessionBoundary><p>Private dashboard</p></SessionBoundary>);expect(screen.queryByText('Private dashboard')).toBeNull();expect(screen.getByText('Redirect to /login')).toBeVisible();});
 it('requires a user as well as authenticated status', () => {model.auth={status:'authenticated',user:null};render(<SessionBoundary><p>Private dashboard</p></SessionBoundary>);expect(screen.getByText('Redirect to /login')).toBeVisible();});
 it('shows the dashboard after a confirmed session', () => {model.auth={status:'authenticated',user:{id:'service-user'}};render(<SessionBoundary><p>Private dashboard</p></SessionBoundary>);expect(screen.getByText('Private dashboard')).toBeVisible();});
 it('keeps signed-in users away from login and signup', () => {model.auth={status:'authenticated',user:{id:'service-user'}};render(<SessionBoundary mode="guest"><p>Login screen</p></SessionBoundary>);expect(screen.queryByText('Login screen')).toBeNull();expect(screen.getByText('Redirect to /genie')).toBeVisible();});
 it('directs a verified account needing preferences to settings, not back to signup', () => {model.auth={status:'authenticated',user:{id:'service-user'},needsProfile:true};render(<SessionBoundary mode="guest"><p>Signup screen</p></SessionBoundary>);expect(screen.getByText('Redirect to /settings')).toBeVisible();});
 it('allows login again only once the service clears the session', () => {model.auth={status:'authenticated',user:{id:'service-user'}};const view=render(<SessionBoundary mode="guest"><p>Login screen</p></SessionBoundary>);model.auth={status:'anonymous',user:null};view.rerender(<SessionBoundary mode="guest"><p>Login screen</p></SessionBoundary>);expect(screen.getByText('Login screen')).toBeVisible();});
 it('never displays private content while a session is being checked', () => {model.auth={status:'loading',user:null};render(<SessionBoundary><p>Private dashboard</p></SessionBoundary>);expect(screen.queryByText('Private dashboard')).toBeNull();expect(screen.getByRole('status')).toHaveTextContent('Checking your account');});
});

it('keeps private content hidden on temporary session-service failure without forcing logout', () => {
  model.auth={status:'unavailable',user:null};
  model.actions={retrySession:vi.fn()};
  model.authError='Could not check your session.';
  render(<SessionBoundary><p>Private dashboard</p></SessionBoundary>);
  expect(screen.queryByText('Private dashboard')).toBeNull();
  expect(screen.queryByText('Redirect to /login')).toBeNull();
  expect(screen.getByRole('button',{name:'Try again'})).toBeVisible();
});
