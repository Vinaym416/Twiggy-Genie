import { SessionBoundary } from '@/components/genie/session-boundary';
import { createFileRoute } from '@tanstack/react-router';
import { AuthPage } from '@/components/genie/account';
export const Route = createFileRoute('/login')({
  head: () => ({ meta: [{ title: 'Sign in | Twiggy Genie' }, { name: 'description', content: 'Your personal food assistant for six Indian cities.' }, { property: 'og:title', content: 'Sign in | Twiggy Genie' }, { property: 'og:description', content: 'Good food. Just ask. Your personal food assistant.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: () => <SessionBoundary mode="guest"><AuthPage/></SessionBoundary>,
});