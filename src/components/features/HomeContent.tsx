import type { BlogListItem } from '@/types/blog';
import FAQ from './FAQ';
import Hero from './Hero';
import HomeBlog from './HomeBlog';
import HomeMasks from './HomeMasks';
import HomePresets from './HomePresets';
import HomeUseCases from './HomeUseCases';
import Pricing from './Pricing';
import UserGallery from './Testimonials';
import styles from './HomeContent.module.css';

type HomeUseCaseItem = {
  slug: string;
  title: string;
  featured_image_urls?: string[];
};

type Props = {
  locale: string;
  initialBlog?: BlogListItem[];
  initialUseCases?: HomeUseCaseItem[];
};

export default function HomeContent({
  locale,
  initialBlog = [],
  initialUseCases = [],
}: Props) {
  return (
    <div className={`${styles.sections} min-h-screen`}>
      <Hero locale={locale} />
      <Pricing locale={locale} />
      <HomePresets locale={locale} />
      <HomeMasks locale={locale} />
      <HomeUseCases initialUseCases={initialUseCases} locale={locale} />
      <UserGallery />
      <HomeBlog initialPosts={initialBlog} locale={locale} />
      <FAQ locale={locale} />
    </div>
  );
}
