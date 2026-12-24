import { SessionBoundary } from '@/components/genie/session-boundary';
import { createFileRoute } from '@tanstack/react-router';
import { OrdersPage } from '@/components/genie/account';
export const Route = createFileRoute('/orders')({
  head: () => ({ meta: [{ title: 'Your orders | Twiggy Genie' }, { name: 'description', content: 'Your personal food assistant for six Indian cities.' }, { property: 'og:title', content: 'Your orders | Twiggy Genie' }, { property: 'og:description', content: 'Good food. Just ask. Your personal food assistant.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: () => <SessionBoundary><OrdersPage/></SessionBoundary>,
});