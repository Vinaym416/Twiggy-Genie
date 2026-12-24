import { createFileRoute } from '@tanstack/react-router';
import { WelcomePage } from '@/components/genie/welcome';
export const Route = createFileRoute('/')({
  head: () => ({ meta: [{ title: 'Your food, figured out | Twiggy Genie' }, { name: 'description', content: 'Your personal food assistant for six Indian cities.' }, { property: 'og:title', content: 'Your food, figured out | Twiggy Genie' }, { property: 'og:description', content: 'Good food. Just ask. Your personal food assistant.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: WelcomePage,
});