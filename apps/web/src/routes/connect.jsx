import { SessionBoundary } from '@/components/genie/session-boundary';
import { createFileRoute } from '@tanstack/react-router';
import { ConnectPage } from '@/components/genie/connect';
export const Route = createFileRoute('/connect')({
  head: () => ({ meta: [{ title: 'Connect your assistant | Twiggy Genie' }, { name: 'description', content: 'Your personal food assistant for six Indian cities.' }, { property: 'og:title', content: 'Connect your assistant | Twiggy Genie' }, { property: 'og:description', content: 'Good food. Just ask. Your personal food assistant.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: () => <SessionBoundary><ConnectPage/></SessionBoundary>,
});