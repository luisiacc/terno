import { POSTS_PART_1 } from "./posts-1";
import { POSTS_PART_2 } from "./posts-2";
import { POSTS_BATCH_1 } from "./posts-batch-1";
import { POSTS_BATCH_2 } from "./posts-batch-2";
import { POSTS_BATCH_3 } from "./posts-batch-3";
import { POSTS_BATCH_4 } from "./posts-batch-4";
import { POSTS_BATCH_5 } from "./posts-batch-5";
import { BLOG_CLUSTERS, type BlogClusterId, type BlogPost } from "./types";

const RAW_POSTS: readonly BlogPost[] = [
  ...POSTS_PART_1,
  ...POSTS_PART_2,
  ...POSTS_BATCH_1,
  ...POSTS_BATCH_2,
  ...POSTS_BATCH_3,
  ...POSTS_BATCH_4,
  ...POSTS_BATCH_5,
];

const CLUSTER_ORDER = new Map(BLOG_CLUSTERS.map((c, idx) => [c.id, idx]));

/** All 100 published blog articles ordered cleanly by topic cluster (plan 361). */
export const BLOG_POSTS: readonly BlogPost[] = [...RAW_POSTS].sort(
  (a, b) => (CLUSTER_ORDER.get(a.cluster) ?? 0) - (CLUSTER_ORDER.get(b.cluster) ?? 0),
);

const BY_SLUG = new Map(BLOG_POSTS.map((p) => [p.slug, p]));

export const postBySlug = (slug: string): BlogPost | undefined => BY_SLUG.get(slug);

export const postsInCluster = (cluster: BlogClusterId): readonly BlogPost[] => BLOG_POSTS.filter((p) => p.cluster === cluster);

export const blogPath = (slug?: string) => (slug ? `/blog/${slug}/` : "/blog/");

export const blogMarkdownPath = (slug: string) => `/blog/${slug}.md`;
